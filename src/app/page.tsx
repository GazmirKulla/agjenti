import Link from "next/link";
import { BrandLogo } from "@/components/brand/logo";
import { LandingHeader } from "@/components/landing/landing-interactive";
import { LandingHero } from "@/components/landing/landing-hero";
import "./landing.css";

const questions = [
  ["Si e nis?", "Krijo një llogari, shto informacionin e biznesit, lidh kanalin e komunikimit dhe zgjidh çfarë mund të bëjë Agjenti."],
  ["A mund t’i përgjigjem vetë klientit?", "Po. Ti dhe ekipi mund t’i ndiqni bisedat, klientët, porositë dhe takimet në panel. Në çdo bisedë mund ta pauzoni Agjentin dhe të përgjigjeni vetë."],
  ["A mund ta përdor nga telefoni?", "Po. Paneli është përshtatur për telefon dhe kompjuter."],
];

export default function HomePage() {
  return (
    <div className="landing-page">
      <a className="lp-skip" href="#permbajtja">Kalo te përmbajtja</a>
      <LandingHeader />
      <main id="permbajtja">
        <LandingHero />
        <section className="lp-questions lp-container" id="pyetje" aria-labelledby="questions-title">
          <h2 id="questions-title">Pyetje të shpeshta</h2>
          <div>
            {questions.map(([question, answer]) => (
              <details key={question}>
                <summary>{question}</summary>
                <p>{answer}</p>
              </details>
            ))}
          </div>
        </section>
      </main>
      <footer className="lp-footer lp-container">
        <Link className="lp-logo" href="/"><BrandLogo size={28} /></Link>
        <div>
          <Link href="/privacy">Privatësia</Link>
          <Link href="/terms">Kushtet</Link>
          <Link href="/support">Mbështetja</Link>
        </div>
      </footer>
    </div>
  );
}
