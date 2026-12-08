import { Routes, Route, Navigate } from 'react-router-dom';
import StatsLayout from './StatsLayout.jsx';
import OperationStatsPage from './OperationStatsPage.jsx';

export default function StatsRoutes() {
  return (
    <Routes>
      <Route element={<StatsLayout />}>
        <Route index element={<OperationStatsPage />} />
        <Route path="*" element={<Navigate to="/stats" replace />} />
      </Route>
    </Routes>
  );
}
