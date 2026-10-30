#!/usr/bin/env python3
"""Prepare a local arm64 simulator review copy from an existing Xcode debug build.

Xcode normally embeds simulated iOS Keychain entitlements in __TEXT,__entitlements.
An old CODE_SIGNING_ALLOWED=NO shell can omit those and fail SecureStore. Re-link
only the SDK debug executor with that section; never weaken storage or change the
native debug dylib. This is NOT a new full native build, physical-device artifact,
profile registration, store signature, provider integration or financial test.
"""
import argparse
import pathlib
import plistlib
import re
import shutil
import subprocess
import tempfile


def run(*args):
    return subprocess.check_output(args, text=True).strip()


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--source-app', required=True, type=pathlib.Path)
parser.add_argument('--output-app', required=True, type=pathlib.Path)
parser.add_argument('--team-id', required=True, help='Actual existing owner-controlled team, not a guessed store identifier')
args = parser.parse_args()
source, output = args.source_app.resolve(), args.output_app.resolve()
if not re.fullmatch(r'[A-Z0-9]{10}', args.team_id):
    raise SystemExit('A real ten-character local team ID is required.')
if output.exists() or source == output:
    raise SystemExit('Output must be a new path; the original native build is never modified.')
if run('uname', '-m') != 'arm64':
    raise SystemExit('This reviewed SDK executor recipe supports arm64 simulator hosts only.')
info = plistlib.loads((source / 'Info.plist').read_bytes())
if info.get('CFBundleIdentifier') != 'app.gambo.mobile' or 'iPhoneSimulator' not in info.get('CFBundleSupportedPlatforms', []):
    raise SystemExit('Only the existing Gambo iPhoneSimulator app is accepted, never an iphoneos binary.')
executable = info.get('CFBundleExecutable')
if not executable or '/' in executable or not (source / (executable + '.debug.dylib')).is_file():
    raise SystemExit('An existing Xcode debug-dylib build is required.')
sdk = pathlib.Path(run('xcrun', '--sdk', 'iphonesimulator', '--show-sdk-path'))
platform = sdk.parents[2]
stub = platform / 'Developer/usr/lib/libPreviewsJITStubExecutor.a'
if not stub.is_file():
    raise SystemExit('The installed simulator SDK debug executor is unavailable.')
output.parent.mkdir(parents=True, exist_ok=True)
shutil.copytree(source, output)
review_info = dict(info)
review_info.update({'EXDevMenuShowFloatingActionButton': False, 'EXDevMenuShowsAtLaunch': False, 'EXDevMenuIsOnboardingFinished': True})
(output / 'Info.plist').write_bytes(plistlib.dumps(review_info))
embedded = output / 'embedded.mobileprovision'
if embedded.exists():
    embedded.unlink()  # The review copy is simulator-only; no device profile is used/exported.
with tempfile.TemporaryDirectory(prefix='gambo-simulator-link-') as directory:
    temp = pathlib.Path(directory)
    debug = executable + '.debug.dylib'
    (temp / 'debug.txt').write_bytes((debug + '\0').encode())
    (temp / 'install.txt').write_bytes(('@rpath/' + debug + '\0').encode())
    identifier = args.team_id + '.' + info['CFBundleIdentifier']
    (temp / 'simulated.xcent').write_bytes(plistlib.dumps({'application-identifier': identifier, 'keychain-access-groups': [identifier]}))
    minimum = info.get('MinimumOSVersion', '16.4')
    if not re.fullmatch(r'\d+(?:\.\d+){0,2}', minimum):
        raise SystemExit('Invalid simulator deployment target.')
    command = ['xcrun', '--sdk', 'iphonesimulator', 'clang', '-target', f'arm64-apple-ios{minimum}-simulator',
               '-isysroot', str(sdk), '-L' + str(sdk / 'usr/lib/swift'),
               '-Wl,-rpath,@executable_path', '-Wl,-rpath,/usr/lib/swift',
               '-Wl,-rpath,@executable_path/Frameworks', '-Wl,-rpath,@loader_path/Frameworks',
               '-e', '___debug_blank_executor_main',
               '-Wl,-sectcreate,__TEXT,__debug_dylib,' + str(temp / 'debug.txt'),
               '-Wl,-sectcreate,__TEXT,__debug_instlnm,' + str(temp / 'install.txt'),
               '-Wl,-sectcreate,__TEXT,__entitlements,' + str(temp / 'simulated.xcent'),
               str(stub), str(output / debug), '-o', str(output / executable)]
    subprocess.run(command, check=True)
subprocess.run(['codesign', '--force', '--sign', '-', '--timestamp=none', str(output)], check=True)
subprocess.run(['codesign', '--verify', str(output)], check=True)
print('Prepared simulator review copy. Native dylib reused; current JS still comes from Metro.')
print('No device profile, private-key export, Apple API, account creation or money action occurred.')
print(output)
