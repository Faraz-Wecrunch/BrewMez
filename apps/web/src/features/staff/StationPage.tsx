import { Link } from 'react-router-dom';
import { Alert } from '../../components/ui';
import { useMe } from '../../lib/session';

/** S3 is built with the stations chunk; this keeps the route and the role landing page honest. */
export function StationPage() {
  const me = useMe();
  const home =
    me.data && (me.data.user.role === 'bar' || me.data.user.role === 'kitchen')
      ? null
      : '/staff/floor';

  return (
    <div className="space-y-3">
      <h1 className="text-lg font-semibold text-slate-900">Station</h1>
      <Alert tone="info">
        The station screen with Start and Ready arrives with the stations chunk.
      </Alert>
      {home && (
        <Link to={home} className="text-sm text-slate-600 underline">
          Back to floor
        </Link>
      )}
    </div>
  );
}
