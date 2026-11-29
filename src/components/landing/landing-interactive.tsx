import Link from "next/link";
import { BrandLogo } from "@/components/brand/logo";

export function LandingHeader() {
  return (
    <header className="lp-header lp-container">
      <Link className="lp-logo brand-logo-heading" href="/"><BrandLogo size={34} priority /></Link>
      <nav className="lp-navigation" aria-label="Navigimi kryesor">
        <a href="#si-funksionon">Si funksionon</a>
        <a href="#pyetje">Pyetje të shpeshta</a>
      </nav>
      <Link className="lp-login" href="/login">Hyr në platformë</Link>
    </header>
  );
}
