import Logo from "./Logo";
import ThemeToggle from "./ThemeToggle";
import { shortenAddress, type Page, type Theme } from "../lib";

/** Top bar: brand, landing nav links, theme switch, wallet connect / address chip. */
export default function TopBar({
  page,
  connected,
  walletAddress,
  theme,
  onToggleTheme,
  onHome,
  onConnect,
  onWallet,
}: {
  page: Page;
  connected: boolean;
  walletAddress: string;
  theme: Theme;
  onToggleTheme: () => void;
  onHome: (anchor?: string) => void;
  onConnect: () => void;
  onWallet: () => void;
}) {
  return (
    <header className="kg-topbar">
      <button type="button" className="kg-brand" onClick={() => onHome()} aria-label="KinGuard home">
        <Logo size={32} />
        <span className="kg-wordmark">
          Kin<em>Guard</em>
        </span>
      </button>
      <div className="kg-topbar-spacer" />
      {page === "landing" && (
        <nav className="kg-nav-links" aria-label="Landing">
          <button type="button" onClick={() => onHome()}>Home</button>
          <button type="button" onClick={() => onHome("pockets")}>Features</button>
          <button type="button" onClick={() => onHome("rules")}>Security</button>
          <button type="button" onClick={() => onHome("proof")}>About</button>
        </nav>
      )}
      <ThemeToggle theme={theme} onToggle={onToggleTheme} />
      {!connected ? (
        <button className="kg-btn kg-connect" onClick={onConnect}>
          Connect Wallet
        </button>
      ) : (
        <button type="button" className="kg-wallet-chip" onClick={onWallet} title={walletAddress}>
          {walletAddress ? shortenAddress(walletAddress) : "Wallet"}
        </button>
      )}
    </header>
  );
}
