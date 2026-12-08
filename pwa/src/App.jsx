import AppRouter from './AppRouter.jsx';
import ContractRequiredRedirect from './components/ContractRequiredRedirect.jsx';
import { useOfflineSync } from './hooks/useOfflineSync.js';

export default function App() {
  useOfflineSync();
  return (
    <>
      <ContractRequiredRedirect />
      <AppRouter />
    </>
  );
}
