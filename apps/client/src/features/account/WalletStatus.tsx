import { useState } from 'react';
import { Button, Text, View } from 'react-native';
import { personalWalletReadinessSchema } from '@gambo/core/account';

const blockers: Record<string, string> = {
  PERSONAL_EOA_OWNERSHIP_REQUIRED: 'Verify your personal signing wallet.',
  DEPOSIT_WALLET_DEPLOYMENT_REQUIRED: 'Review a sponsored deployment for your existing personal signer below.',
  REVIEW_BOUNDED_APPROVALS: 'Review exact capped token allowances and named position operators.',
  VENUE_CREDENTIAL_AUTH_REQUIRED: 'Review the original credential-purpose authentication step.',
};
export function WalletStatus({ value }: { value: unknown }) {
  const [details, setDetails] = useState(false);
  const parsed = personalWalletReadinessSchema.safeParse(value);
  if (!parsed.success) return <Text>Personal wallet readiness is not verified. Refresh when account services are configured.</Text>;
  const status = parsed.data;
  return <View style={{ gap: 10 }}>
    <Text>{status.links.length ? 'Personal signing-wallet ownership is linked.' : 'Personal wallet ownership still needs verification.'}</Text>
    <Text>{status.ready ? 'Wallet setup was verified. Each trade, funding route and withdrawal still requires independent fresh permission and explicit review.' : 'Trading, funding and withdrawals are not enabled by linking a wallet.'}</Text>
    {status.blockers.map((code) => <Text key={code}>• {blockers[code] ?? 'An additional verified account-setup step is required.'}</Text>)}
    <Button title={details ? 'Hide wallet details' : 'Show wallet details'} onPress={() => setDetails((value) => !value)} />
    {details ? <>
      <Text>Polygon 137 · personal type-3 trading wallet</Text>
      {status.links.map((link) => <Text selectable key={link.ownerEoa}>Linked signer: {link.ownerEoa}</Text>)}
      {status.wallets.map((wallet) => <Text selectable key={wallet.id}>Personal Deposit Wallet: {wallet.depositWallet}{'\n'}Setup: {wallet.provisioningStatus}</Text>)}
      {status.wallets.length === 0 ? <Text>No personal Deposit Wallet is recorded. A linked signer is not proof of deployment or balance.</Text> : null}
    </> : null}
  </View>;
}
