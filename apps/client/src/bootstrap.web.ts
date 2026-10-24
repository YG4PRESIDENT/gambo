// Define Privy's styled components before Router lazily loads route modules
// during React rendering; otherwise styled-components' dev hook probe runs there.
// This is definitions only, not login, wallet creation, funding or signing.
import '@privy-io/react-auth';
