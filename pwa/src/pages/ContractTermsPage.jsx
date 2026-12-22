import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext.jsx';
import { acceptContract, fetchContractStatus } from '../services/contractsApi.js';
import { resolveAppRole } from '../utils/userRole.js';

const TERMS_SECTIONS = [
  {
    title: 'Términos y Condiciones de Uso',
    paragraphs: [
      'Estos Términos y Condiciones regulan el acceso y uso de la plataforma de la Asociación de Fruticultores de Llano Bonito de León Cortés, desarrollada para la gestión integral de fincas y empresas agrícolas.',

      'Al crear una cuenta, iniciar sesión o utilizar cualquiera de las funcionalidades de la plataforma, el usuario declara haber leído, comprendido y aceptado íntegramente el presente documento, así como las políticas de privacidad y tratamiento de datos aquí descritas.',

      'Asimismo, reconoce que estos términos constituyen un acuerdo vinculante entre el usuario y la Asociación de Fruticultores de Llano Bonito de León Cortés respecto al uso de la plataforma y de los servicios que esta ofrece. Si el usuario no está de acuerdo con cualquiera de las disposiciones aquí establecidas, deberá abstenerse de utilizar la plataforma.',
    ],
  },

  {
    title: '1. Compromiso de confidencialidad y privacidad',
    subtitle: 'Tus datos son tuyos',
    paragraphs: [
      'La información que registras en la plataforma pertenece a tu empresa. Nuestro objetivo es brindarte herramientas para administrar tu operación, por lo que actuamos únicamente como custodios tecnológicos de dicha información.',

      'Toda la información específica que ingreses, incluyendo datos de asociados, clientes, trabajadores, fincas, recepción y selección de fruta, inventario, alistado, ventas, labores, planillas, activos, gastos, unidades de transporte, ubicaciones, registros financieros y cualquier otro dato generado durante el uso de la plataforma, será tratada como información confidencial.',

      'No venderemos, alquilaremos, intercambiaremos ni cederemos tu información personal o comercial a terceros con fines comerciales, publicitarios o de mercadeo sin contar con tu autorización expresa, salvo cuando una autoridad competente lo requiera conforme a la legislación aplicable.',

      'Únicamente las personas que autorices dentro de tu organización podrán acceder a la información registrada en tu cuenta, según los permisos y roles que configures dentro de la plataforma.',

      'Implementamos medidas técnicas, administrativas y organizativas orientadas a proteger la confidencialidad, disponibilidad e integridad de la información. Estas medidas incluyen controles de acceso, autenticación de usuarios, cifrado de comunicaciones, respaldos periódicos y monitoreo de la infraestructura tecnológica.',

      'Aunque empleamos buenas prácticas de seguridad informática, ningún sistema conectado a Internet puede garantizar una seguridad absoluta. En consecuencia, el usuario reconoce que existe un riesgo inherente asociado al uso de servicios digitales y acepta que la plataforma no puede garantizar una protección del cien por ciento frente a eventos extraordinarios o ataques informáticos.',

      'Nos comprometemos a utilizar la información únicamente para prestar los servicios contratados, mejorar el funcionamiento de la plataforma y cumplir con las obligaciones legales correspondientes.',
    ],
  },

  {
    title: '2. Propiedad de la información y de la plataforma',
    subtitle: 'La información de la asociación sigue siendo de la asociación',
    paragraphs: [
      'Toda la información registrada en la plataforma continúa siendo de la asociación que la genera.',

      'La plataforma únicamente almacena, procesa y muestra esa información para prestar el servicio.',

      'Las pantallas, los formatos de los documentos y el funcionamiento del programa forman parte de la plataforma. Eso no transfiere a terceros la información registrada por la asociación.',

      'El código fuente del programa es de Vera Valverde Navarro. El uso de la plataforma por parte de la asociación no le transfiere la propiedad de ese código fuente.',
    ],
  },

  {
    title: '3. Suscripción y costos de servicios externos',
    subtitle: 'El uso del software depende de la suscripción acordada',
    paragraphs: [
      'El uso del software está ligado al pago de la suscripción mensual acordada con la Asociación de Fruticultores de Llano Bonito de León Cortés.',

      'Anualmente, la mensualidad aumentará un 5 %, tomando en cuenta el aumento en el costo de servidores y de administradores de bases de datos.',

      'El uso de sistemas externos, como los proveedores de dominios, puede aumentar los costos del servicio. Esos costos los cubre la Asociación.',
    ],
  },

  {
    title: '4. Cálculos y reglas de la asociación',
    subtitle: 'Los resultados siguen lo que la asociación definió',
    paragraphs: [
      'Los cálculos de la plataforma, incluidos los de recepción, selección, inventario, alistado, ventas, labores, planillas, gastos y cualquier otro resultado numérico, se hicieron como la asociación los solicitó y respetando sus reglas de negocio.',

      'En todo momento se procuró que esos cálculos fueran lo más exactos posible, dentro de las reglas definidas por la asociación.',

      'Si un dato mostrado por la plataforma no coincide con una medición, un documento o una interpretación posterior de la operación real, esa diferencia no es responsabilidad de la plataforma. El resultado corresponde a la aplicación de las reglas que la asociación pidió para el programa.',
    ],
  },

  {
    title: '5. Revocación del consentimiento y eliminación de la cuenta',
    subtitle: 'Tú decides cuándo dejar de utilizar la plataforma',
    paragraphs: [
      'El usuario puede dejar de utilizar la plataforma en cualquier momento y solicitar el cierre de su cuenta conforme a los procedimientos establecidos.',

      'Una vez recibida la solicitud, la plataforma iniciará el proceso de desactivación de la cuenta y dejará de prestar los servicios asociados a la misma.',

      'Los datos personales y la información individual asociada al usuario dejarán de estar disponibles para el acceso normal de la plataforma y serán conservados únicamente cuando exista una obligación legal, tributaria, contable o regulatoria que así lo requiera.',

      'La revocación del consentimiento no afectará los tratamientos realizados de forma lícita con anterioridad a la fecha en que dicha revocación sea efectiva.',
    ],
  },

  {
    title: '6. Uso responsable de la plataforma',
    subtitle: 'Un entorno seguro para todos',
    paragraphs: [
      'El usuario se compromete a utilizar la plataforma de buena fe, proporcionando información veraz, completa y actualizada cuando corresponda.',

      'No está permitido utilizar la plataforma para realizar actividades ilícitas, introducir información fraudulenta, intentar acceder sin autorización a cuentas de otros usuarios, vulnerar los mecanismos de seguridad, alterar el funcionamiento del sistema o realizar acciones que puedan afectar la disponibilidad o integridad de los servicios ofrecidos.',

      'La plataforma podrá suspender temporal o definitivamente el acceso cuando detecte usos indebidos, actividades fraudulentas, intentos de intrusión o incumplimientos graves de estos términos, sin perjuicio de las acciones legales que correspondan.',
    ],
  },

  {
    title: '7. Disponibilidad del servicio',
    subtitle: 'Compromiso con la continuidad del servicio',
    paragraphs: [
      'Realizamos esfuerzos razonables para mantener la plataforma disponible de forma continua; sin embargo, pueden existir interrupciones ocasionadas por mantenimientos programados, actualizaciones, fallos de infraestructura, problemas de conectividad, eventos de fuerza mayor o situaciones fuera de nuestro control.',

      'Siempre que sea posible, los mantenimientos programados serán comunicados con anticipación. En caso de incidencias inesperadas, trabajaremos para restablecer el servicio en el menor tiempo posible y minimizar el impacto sobre las operaciones de los usuarios.',

      'La plataforma no será responsable por pérdidas derivadas de interrupciones ocasionadas por servicios de terceros, fallas del servicio de Internet, fallos eléctricos, desastres naturales u otras circunstancias que escapen a nuestro control razonable.',
    ],
  },

  {
    title: '8. Actualización de estos términos',
    subtitle: 'Evolución constante de la plataforma',
    paragraphs: [
      'Estos Términos y Condiciones podrán modificarse cuando sea necesario incorporar nuevas funcionalidades, cumplir cambios regulatorios, mejorar la seguridad o adaptar la plataforma a nuevas necesidades del servicio.',

      'Cuando las modificaciones sean relevantes, los usuarios serán notificados antes de su entrada en vigor mediante la propia plataforma o por los medios de contacto registrados en la cuenta.',

      'El uso continuo de la plataforma después de la entrada en vigor de las modificaciones constituirá la aceptación de los nuevos Términos y Condiciones.',

      'La fecha de la última actualización estará disponible dentro de este documento para que los usuarios puedan consultar la versión vigente en cualquier momento.',
    ],
  },
];

export default function ContractTermsPage() {
  const { user, ready, refreshProfile, signOut } = useAuth();
  const navigate = useNavigate();
  const [accepted, setAccepted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [gateLoading, setGateLoading] = useState(true);
  const [mustAccept, setMustAccept] = useState(true);
  const [contractVersion, setContractVersion] = useState('1.0');
  const [previousContractVersion, setPreviousContractVersion] = useState(null);

  useEffect(() => {
    if (!ready) return;
    if (!user) {
      navigate('/login', { replace: true });
      return;
    }
    if (resolveAppRole(user) !== 'admin') {
      navigate('/dashboard', { replace: true });
      return;
    }

    let cancelled = false;
    setGateLoading(true);
    (async () => {
      try {
        const status = await fetchContractStatus();
        if (cancelled) return;
        setContractVersion(status.contractVersion || user.contractVersion || '1.0');
        setPreviousContractVersion(status.previousContractVersion ?? null);
        if (status.requiresContractAcceptance === false) {
          setMustAccept(false);
          navigate('/dashboard', { replace: true });
          return;
        }
        setMustAccept(true);
      } catch {
        if (!cancelled) {
          setContractVersion(user.contractVersion || '1.0');
          setPreviousContractVersion(user.previousContractVersion ?? null);
          setMustAccept(true);
        }
      } finally {
        if (!cancelled) setGateLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [ready, user, navigate]);

  async function handleLogout() {
    await signOut();
    navigate('/login', { replace: true });
  }

  async function handleContinue(e) {
    e.preventDefault();
    if (!accepted) {
      setError('Debes marcar la casilla para continuar.');
      return;
    }
    setError('');
    setLoading(true);
    try {
      const version = contractVersion || '1.0';
      await acceptContract(version);
      await refreshProfile();
      navigate('/dashboard', { replace: true });
    } catch (err) {
      setError(err?.message || 'No se pudo registrar la aceptación. Intenta de nuevo.');
    } finally {
      setLoading(false);
    }
  }

  if (!ready || !user || gateLoading || !mustAccept) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-lime-50 text-sm text-lime-900">
        Cargando…
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-b from-lime-50 via-amber-50/30 to-lime-100/80">
      <header className="border-b border-lime-200/80 bg-white/90 px-4 py-4 shadow-sm">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-3">
            <img src="/images/FONDO%20BLANCO%201.png" alt="Asociación de Fruticultores de Llano Bonito de León Cortés" className="h-10 w-auto shrink-0 object-contain" />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-lime-950">Términos y condiciones</p>
              <p className="truncate text-xs text-lime-800/80">Versión {contractVersion}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="shrink-0 text-sm font-medium text-lime-800 underline decoration-lime-300 underline-offset-2 hover:text-lime-950"
          >
            Cerrar sesión
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-8">
        <div className="rounded-2xl border border-lime-200/80 bg-white/95 p-6 shadow-md shadow-lime-900/5 sm:p-8">
          <h1 className="text-xl font-semibold text-lime-950">Antes de continuar</h1>
          {previousContractVersion ? (
            <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm leading-relaxed text-amber-950">
              Se publicó una nueva versión de los términos (v{contractVersion}). La organización había aceptado
              la versión {previousContractVersion}; debe aceptar la versión actual para volver a usar el panel.
            </p>
          ) : (
            <p className="mt-2 text-sm leading-relaxed text-lime-900/85">
              Como administrador de la organización, debes aceptar los siguientes términos para habilitar el
              panel de gestión. La aceptación queda registrada para toda la organización; otros administradores
              podrán ingresar sin repetir este paso.
            </p>
          )}

          <div className="mt-8 space-y-8">
            {TERMS_SECTIONS.map((section) => (
              <section key={section.title} className="space-y-3">
                <div>
                  <h2 className="text-base font-semibold text-lime-900">{section.title}</h2>
                  {section.subtitle ? (
                    <p className="mt-0.5 text-sm font-medium text-lime-800/90">{section.subtitle}</p>
                  ) : null}
                </div>
                {section.paragraphs?.map((p) => (
                  <p key={p} className="text-sm leading-relaxed text-slate-700">
                    {p}
                  </p>
                ))}
                {section.bullets ? (
                  <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed text-slate-700">
                    {section.bullets.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                ) : null}
                {section.footer ? (
                  <p className="text-sm leading-relaxed text-slate-700">{section.footer}</p>
                ) : null}
              </section>
            ))}
          </div>

          <form className="mt-10 space-y-4 border-t border-lime-100 pt-6" onSubmit={handleContinue}>
            <label className="flex cursor-pointer items-start gap-3 text-sm text-slate-800">
              <input
                type="checkbox"
                checked={accepted}
                onChange={(e) => {
                  setAccepted(e.target.checked);
                  if (e.target.checked) setError('');
                }}
                className="mt-0.5 shrink-0"
              />
              <span>
                He leído y acepto los términos y condiciones (versión {contractVersion}) en nombre de la
                organización.
              </span>
            </label>

            {error ? (
              <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
                {error}
              </p>
            ) : null}

            <button
              type="submit"
              disabled={loading || !accepted}
              className="w-full rounded-lg bg-lime-700 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition enabled:hover:bg-lime-800 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto sm:min-w-[12rem]"
            >
              {loading ? 'Registrando…' : 'Continuar al panel'}
            </button>
          </form>
        </div>
      </main>
    </div>
  );
}
