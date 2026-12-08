import { Navigate, Route, Routes } from 'react-router-dom';
import ExpensesLayout from './ExpensesLayout.jsx';
import AssociationExpensesPage from './AssociationExpensesPage.jsx';

export default function ExpensesRoutes() {
  return (
    <Routes>
      <Route element={<ExpensesLayout />}>
        <Route index element={<AssociationExpensesPage />} />
        <Route path="historial" element={<AssociationExpensesPage />} />
        <Route path="*" element={<Navigate to="/expenses/historial" replace />} />
      </Route>
    </Routes>
  );
}
