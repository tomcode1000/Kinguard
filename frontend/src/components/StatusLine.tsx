/** Provider / deployment warnings, the pause banner and the status line under the top bar. */
export default function StatusLine({
  hasProvider,
  hasDeployment,
  paused,
  isAppPage,
  status,
}: {
  hasProvider: boolean;
  hasDeployment: boolean;
  paused: boolean | null;
  isAppPage: boolean;
  status: string;
}) {
  return (
    <>
      {!hasProvider && <p className="kg-alert">Set VITE_DEMETER_API_KEY in .env.local first.</p>}
      {hasProvider && !hasDeployment && (
        <p className="kg-warn">
          No Settings deployment in .env.local. Run `just settings-init` in off-chain, then copy
          the seed tx hash and auth key hash into .env.local.
        </p>
      )}
      {paused !== null && isAppPage && (
        <p>
          Protocol {paused ? "PAUSED. All pocket spends are blocked." : "not paused"}
          {paused && <span className="kg-badge kg-badge-paused">PAUSED</span>}
        </p>
      )}
      {status && <p className="kg-status">{status}</p>}
    </>
  );
}
