import { useEffect, useState } from 'react';
import { sandboxPreviewSchema, type SandboxPreview } from '@gambo/core/sandbox';
import { editorInput, type Editor } from '../../state/slip-model';
import { apiV1Request } from '../../api';
import { useSandbox } from '../../sandbox/SandboxProvider';

export function useSlipPreview(editor: Editor) {
  const sandbox = useSandbox();
  const [result, setResult] = useState<{ key: string; preview: SandboxPreview } | null>(null);
  const [error, setError] = useState('');
  const source = sandbox.source, key = `${source}:${JSON.stringify(editor)}`;
  useEffect(() => {
    const abort = new AbortController();
    if (!sandbox.enabled || !sandbox.ready || !editor.selections.length) return;
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const input = editorInput({ ...editor, text: editor.text.trim() || 'Manual selections (no written take).' });
          const value = await apiV1Request<{ preview: SandboxPreview }>('/api/v1/sandbox/preview', { body: { input, source }, signal: abort.signal });
          if (!abort.signal.aborted) { setResult({ key, preview: sandboxPreviewSchema.parse(value.preview) }); setError(''); }
        } catch (cause) { if (!abort.signal.aborted) { setResult(null); setError(cause instanceof Error ? cause.message : 'Refresh your picks to see the price.'); } }
      })();
    }, 300);
    return () => { clearTimeout(timer); abort.abort(); };
  }, [editor, key, source, sandbox.enabled, sandbox.ready]);
  return { preview: result?.key === key ? result.preview : null, error };
}
