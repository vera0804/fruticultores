import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext.jsx';
import SuperadminPlanSummary from '../components/SuperadminPlanSummary.jsx';
import SuperadminShell from '../layouts/SuperadminShell.jsx';
import { formatLicenseDateFromApi } from '../utils/licenseExpiryDisplay.js';
import PasswordPolicyHint from '../components/PasswordPolicyHint.jsx';
import { validatePasswordPolicy } from '../utils/passwordPolicy.js';
import {
  fetchSuperadminClient,
  fetchSuperadminPlans,
  renewSuperadminClientLicense,
  resendSuperadminClientAdminCredentials,
  setSuperadminClientStatus,
  superadminEnterTenant,
  updateSuperadminClientName,
  updateSuperadminClientAdminEmail,
} from '../services/superadminApi.js';

function clientStatusLabel(status) {
  const s = String(status || '').toLowerCase();
  if (s === 'active') return 'Activa';
  if (s === 'suspended') return 'Suspendida';
  if (s === 'license_expired') return 'Licencia vencida';
  return status || '—';
}

function statusBadgeClass(status) {
  const s = String(status || '').toLowerCase();
  if (s === 'active') return 'bg-lime-100 text-lime-900';
  if (s === 'suspended') return 'bg-amber-100 text-amber-900';
  if (s === 'license_expired') return 'bg-rose-100 text-rose-900';
  return 'bg-slate-100 text-slate-700';
}

export default function SuperadminClientDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { setUser } = useAuth();
  const [client, setClient] = useState(null);
  const [plans, setPlans] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [nameDraft, setNameDraft] = useState('');
  const [savingName, setSavingName] = useState(false);
  const [statusBusy, setStatusBusy] = useState(false);
  const [renewing, setRenewing] = useState(false);
  const [renewForm, setRenewForm] = useState({
    plan_id: '',
    license_starts_on: '',
    billing_anchor_day: '',
    trial_days_override: '',
  });
  const [adminEmail, setAdminEmail] = useState('');
  const [savingAdminEmail, setSavingAdminEmail] = useState(false);
  const [adminSuccess, setAdminSuccess] = useState('');
  const [resendForm, setResendForm] = useState({
    generate_password: true,
    admin_password: '',
  });
  const [resendingCredentials, setResendingCredentials] = useState(false);

  const selectedRenewPlan = plans.find((p) => p.id === renewForm.plan_id);
  const renewBillingModel = selectedRenewPlan?.billing_model || 'perpetual';
  const isSuspended = String(client?.status || '').toLowerCase() === 'suspended';
  const isActive = String(client?.status || '').toLowerCase() === 'active';

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [detail, planRows] = await Promise.all([fetchSuperadminClient(id), fetchSuperadminPlans()]);
      setClient(detail);
      setNameDraft(detail?.name || '');
      setAdminEmail(detail?.admin_email || '');
      setAdminSuccess('');
      setPlans(planRows);
      setRenewForm((f) => ({
        ...f,
        plan_id: detail?.plan_id || planRows[0]?.id || '',
      }));
    } catch (e) {
      setClient(null);
      setError(e?.message || 'No se pudo cargar la organización.');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleSaveName(e) {
    e.preventDefault();
    const next = nameDraft.trim();
    if (!next) {
      setError('El nombre es obligatorio.');
      return;
    }
    setSavingName(true);
    setError('');
    try {
      const updated = await updateSuperadminClientName(id, next);
      setClient(updated);
      setNameDraft(updated.name || next);
    } catch (e) {
      setError(e?.message || 'No se pudo guardar el nombre.');
    } finally {
      setSavingName(false);
    }
  }

  async function handleStatus(nextStatus) {
    setStatusBusy(true);
    setError('');
    try {
      const result = await setSuperadminClientStatus(id, nextStatus);
      setClient(result.client);
      setNameDraft(result.client?.name || '');
    } catch (e) {
      setError(e?.message || 'No se pudo cambiar el estado.');
    } finally {
      setStatusBusy(false);
    }
  }

  async function handleRenew(e) {
    e.preventDefault();
    setRenewing(true);
    setError('');
    try {
      const payload = { plan_id: renewForm.plan_id };
      if (renewForm.license_starts_on.trim()) {
        payload.license_starts_on = renewForm.license_starts_on.trim();
      }
      if (renewBillingModel === 'monthly_anchor' && renewForm.billing_anchor_day) {
        payload.billing_anchor_day = Number(renewForm.billing_anchor_day);
      }
      if (renewBillingModel === 'trial_days' && renewForm.trial_days_override) {
        payload.trial_days_override = Number(renewForm.trial_days_override);
      }
      await renewSuperadminClientLicense(id, payload);
      await load();
    } catch (e) {
      setError(e?.message || 'No se pudo renovar la licencia.');
    } finally {
      setRenewing(false);
    }
  }

  async function handleEnter() {
    setError('');
    try {
      const profile = await superadminEnterTenant(id);
      setUser(profile);
      navigate('/dashboard', { replace: true });
    } catch (e) {
      setError(e?.message || 'No se pudo entrar a la organización.');
    }
  }

  async function handleSaveAdminEmail(e) {
    e.preventDefault();
    setSavingAdminEmail(true);
    setError('');
    setAdminSuccess('');
    try {
      const updated = await updateSuperadminClientAdminEmail(id, adminEmail.trim());
      setClient(updated);
      setAdminEmail(updated.admin_email || '');
      setAdminSuccess('Correo del administrador actualizado.');
    } catch (e) {
      setError(e?.message || 'No se pudo actualizar el correo.');
    } finally {
      setSavingAdminEmail(false);
    }
  }

  async function handleResendCredentials(e) {
    e.preventDefault();
    setError('');
    setAdminSuccess('');
    if (!resendForm.generate_password) {
      const policyErr = validatePasswordPolicy(resendForm.admin_password);
      if (policyErr) {
        setError(policyErr);
        return;
      }
    }
    const msg = resendForm.generate_password
      ? '¿Generar una contraseña nueva y enviarla por correo al administrador? Se cerrarán sus sesiones activas.'
      : '¿Enviar la contraseña indicada por correo al administrador? Se cerrarán sus sesiones activas.';
    if (!window.confirm(msg)) return;
    setResendingCredentials(true);
    try {
      const payload = {
        generate_password: resendForm.generate_password,
      };
      if (!resendForm.generate_password) {
        payload.admin_password = resendForm.admin_password;
      }
      const updated = await resendSuperadminClientAdminCredentials(id, payload);
      setClient(updated);
      if (updated?.welcome_email_sent) {
        setAdminSuccess('Contraseña restablecida y correo enviado con las credenciales de acceso.');
      } else if (updated?.welcome_email_warning) {
        setAdminSuccess(
          `Contraseña restablecida, pero no se pudo enviar el correo: ${updated.welcome_email_warning}`
        );
      } else {
        setAdminSuccess('Contraseña restablecida.');
      }
      setResendForm({ generate_password: true, admin_password: '' });
    } catch (e) {
      setError(e?.message || 'No se pudieron reenviar las credenciales.');
    } finally {
      setResendingCredentials(false);
    }
  }

  return (
    <SuperadminShell
      title="organización"
      subtitle="Administre plan, licencia y estado de la organización."
    >
      <div className="mb-4">
        <Link
          to="/superadmin/clients"
          className="text-sm font-medium text-lime-800 underline hover:text-lime-950"
        >
          ← Volver al listado
        </Link>
      </div>

      {error ? (
        <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-800">
          {error}
        </div>
      ) : null}
      {adminSuccess ? (
        <div className="mb-4 rounded-lg border border-lime-200 bg-lime-50 px-4 py-2 text-sm text-lime-900">
          {adminSuccess}
        </div>
      ) : null}

      {loading ? (
        <p className="text-sm text-slate-500">Cargando…</p>
      ) : !client ? (
        <p className="text-sm text-slate-500">Organización no encontrada.</p>
      ) : (
        <div className="space-y-4">
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">{client.name}</h2>
                <span
                  className={`mt-2 inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ${statusBadgeClass(client.status)}`}
                >
                  {clientStatusLabel(client.status)}
                </span>
              </div>
              <button
                type="button"
                onClick={handleEnter}
                className="rounded-lg border border-lime-700 px-4 py-2 text-sm font-semibold text-lime-800 hover:bg-lime-50"
              >
                Entrar
              </button>
            </div>

            <dl className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">Plan</dt>
                <dd className="mt-0.5 text-sm text-slate-800">{client.plan_name || '—'}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">Vencimiento</dt>
                <dd className="mt-0.5 text-sm text-slate-800">
                  {client.license_expires_on_display ||
                    formatLicenseDateFromApi(client.license_expires_on) ||
                    'Sin vencimiento'}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
                  Correo del administrador
                </dt>
                <dd className="mt-0.5 text-sm text-slate-800">{client.admin_email || '—'}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
                  Usuarios activos
                </dt>
                <dd className="mt-0.5 text-sm text-slate-800">{client.active_users_count ?? 0}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
                  Fincas operativas activas
                </dt>
                <dd className="mt-0.5 text-sm text-slate-800">{client.active_lots_count ?? 0}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">Alta</dt>
                <dd className="mt-0.5 text-sm text-slate-800">
                  {client.created_at ? String(client.created_at).slice(0, 10) : '—'}
                </dd>
              </div>
            </dl>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Editar nombre</h3>
            <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={handleSaveName}>
              <label className="min-w-[16rem] flex-1 text-sm">
                <span className="mb-1 block text-slate-600">Nombre de la organización</span>
                <input
                  className="w-full rounded border border-slate-300 px-3 py-2"
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  disabled={savingName || statusBusy || renewing}
                />
              </label>
              <button
                type="submit"
                disabled={savingName || statusBusy || renewing}
                className="rounded-lg bg-lime-700 px-4 py-2 text-sm font-medium text-white hover:bg-lime-800 disabled:opacity-60"
              >
                {savingName ? 'Guardando…' : 'Guardar nombre'}
              </button>
            </form>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-500">
              Administrador de la organización
            </h3>
            <p className="mt-2 text-sm text-slate-600">
              Corrija el correo si se registró mal o reenvíe las credenciales con una contraseña nueva.
            </p>
            {client.admin_email ? (
              <form className="mt-4 flex flex-wrap items-end gap-3" onSubmit={handleSaveAdminEmail}>
                <label className="block min-w-[16rem] flex-1 text-sm">
                  <span className="text-slate-600">Correo del administrador</span>
                  <input
                    type="email"
                    required
                    autoComplete="off"
                    className="mt-1 w-full rounded border border-slate-300 px-3 py-2"
                    value={adminEmail}
                    onChange={(e) => setAdminEmail(e.target.value)}
                    disabled={savingAdminEmail || resendingCredentials || statusBusy || renewing}
                  />
                </label>
                <button
                  type="submit"
                  disabled={
                    savingAdminEmail ||
                    resendingCredentials ||
                    statusBusy ||
                    renewing ||
                    adminEmail.trim() === (client.admin_email || '')
                  }
                  className="rounded-lg bg-lime-700 px-4 py-2 text-sm font-medium text-white hover:bg-lime-800 disabled:opacity-60"
                >
                  {savingAdminEmail ? 'Guardando…' : 'Guardar correo'}
                </button>
              </form>
            ) : (
              <p className="mt-3 text-sm text-amber-800">
                Esta organización no tiene un administrador activo registrado.
              </p>
            )}

            {client.admin_email ? (
              <form
                className="mt-6 space-y-3 border-t border-slate-100 pt-4"
                onSubmit={handleResendCredentials}
              >
                <h4 className="text-sm font-semibold text-slate-800">Reenviar credenciales</h4>
                {adminEmail.trim() !== (client.admin_email || '') ? (
                  <p className="text-xs text-amber-800">
                    Hay cambios pendientes en el correo. Pulse «Guardar correo» antes de reenviar credenciales.
                  </p>
                ) : null}
                <label className="flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={resendForm.generate_password}
                    onChange={(e) =>
                      setResendForm((f) => ({
                        ...f,
                        generate_password: e.target.checked,
                        admin_password: e.target.checked ? '' : f.admin_password,
                      }))
                    }
                    disabled={resendingCredentials || savingAdminEmail}
                  />
                  Generar contraseña nueva automáticamente
                </label>
                {!resendForm.generate_password ? (
                  <label className="block max-w-md text-sm">
                    <span className="text-slate-600">Contraseña nueva</span>
                    <input
                      type="password"
                      required
                      autoComplete="new-password"
                      className="mt-1 w-full rounded border border-slate-300 px-3 py-2"
                      value={resendForm.admin_password}
                      onChange={(e) =>
                        setResendForm((f) => ({ ...f, admin_password: e.target.value }))
                      }
                      disabled={resendingCredentials || savingAdminEmail}
                    />
                    <PasswordPolicyHint className="mt-1" />
                  </label>
                ) : null}
                <p className="text-xs text-slate-500">
                  Se enviará un correo de bienvenida a{' '}
                  <strong>{adminEmail.trim() || client.admin_email}</strong> con el enlace de acceso y la
                  contraseña. Las sesiones abiertas del administrador se cerrarán.
                </p>
                <button
                  type="submit"
                  disabled={
                    resendingCredentials ||
                    savingAdminEmail ||
                    adminEmail.trim() !== (client.admin_email || '')
                  }
                  className="rounded-lg border border-lime-700 px-4 py-2 text-sm font-medium text-lime-800 hover:bg-lime-50 disabled:opacity-60"
                >
                  {resendingCredentials ? 'Enviando…' : 'Reenviar credenciales por correo'}
                </button>
              </form>
            ) : null}
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Estado</h3>
            <p className="mt-2 text-sm text-slate-600">
              Suspender cierra todas las sesiones de los usuarios de la organización. Reactivar deja la
              organización en activa; si la licencia sigue vencida, los usuarios no podrán entrar hasta
              renovar.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {isActive ? (
                <button
                  type="button"
                  disabled={statusBusy || savingName || renewing}
                  onClick={() => handleStatus('suspended')}
                  className="rounded-lg border border-amber-600 px-4 py-2 text-sm font-semibold text-amber-900 hover:bg-amber-50 disabled:opacity-60"
                >
                  {statusBusy ? 'Procesando…' : 'Suspender'}
                </button>
              ) : null}
              {isSuspended ? (
                <button
                  type="button"
                  disabled={statusBusy || savingName || renewing}
                  onClick={() => handleStatus('active')}
                  className="rounded-lg border border-lime-700 px-4 py-2 text-sm font-semibold text-lime-800 hover:bg-lime-50 disabled:opacity-60"
                >
                  {statusBusy ? 'Procesando…' : 'Reactivar'}
                </button>
              ) : null}
            </div>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Renovar licencia</h3>
            <form className="mt-4 grid gap-3 sm:grid-cols-2" onSubmit={handleRenew}>
              <div className="sm:col-span-2">
                <label className="block text-sm">
                  <span className="text-slate-600">Plan</span>
                  <select
                    required
                    className="mt-1 w-full rounded border border-slate-300 px-3 py-2"
                    value={renewForm.plan_id}
                    onChange={(e) => setRenewForm((f) => ({ ...f, plan_id: e.target.value }))}
                    disabled={renewing || statusBusy}
                  >
                    {plans.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
                <SuperadminPlanSummary plan={selectedRenewPlan} />
              </div>
              <label className="block text-sm">
                <span className="text-slate-600">Inicio de licencia (opcional)</span>
                <input
                  type="date"
                  className="mt-1 w-full rounded border border-slate-300 px-3 py-2"
                  value={renewForm.license_starts_on}
                  onChange={(e) => setRenewForm((f) => ({ ...f, license_starts_on: e.target.value }))}
                  disabled={renewing || statusBusy}
                />
              </label>
              {renewBillingModel === 'monthly_anchor' ? (
                <label className="block text-sm">
                  <span className="text-slate-600">Día de pago mensual (1–28)</span>
                  <input
                    type="number"
                    min={1}
                    max={28}
                    className="mt-1 w-full rounded border border-slate-300 px-3 py-2"
                    value={renewForm.billing_anchor_day}
                    onChange={(e) => setRenewForm((f) => ({ ...f, billing_anchor_day: e.target.value }))}
                    disabled={renewing || statusBusy}
                  />
                </label>
              ) : null}
              {renewBillingModel === 'trial_days' ? (
                <label className="block text-sm">
                  <span className="text-slate-600">
                    Días de demo{' '}
                    {selectedRenewPlan?.trial_days ? `(plan: ${selectedRenewPlan.trial_days})` : ''}
                  </span>
                  <input
                    type="number"
                    min={1}
                    className="mt-1 w-full rounded border border-slate-300 px-3 py-2"
                    value={renewForm.trial_days_override}
                    onChange={(e) => setRenewForm((f) => ({ ...f, trial_days_override: e.target.value }))}
                    disabled={renewing || statusBusy}
                  />
                </label>
              ) : null}
              <div className="sm:col-span-2">
                <button
                  type="submit"
                  disabled={renewing || statusBusy || !plans.length}
                  className="rounded-lg bg-lime-700 px-4 py-2 text-sm font-medium text-white hover:bg-lime-800 disabled:opacity-60"
                >
                  {renewing ? 'Renovando…' : 'Renovar licencia'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </SuperadminShell>
  );
}
