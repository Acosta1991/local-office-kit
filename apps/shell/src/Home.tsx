import type { ToolManifest } from '@lok/core';

interface HomeProps {
  tools: ToolManifest[];
}

export function Home({ tools }: HomeProps) {
  return (
    <div className="home">
      <header className="home-header">
        <h1>Local Office Kit</h1>
        <p className="tagline">
          Privacy-first micro-apps powered by a local LLM. Everything runs on
          your machine — no cloud, no account, no telemetry.
        </p>
      </header>

      <section className="tool-catalog">
        <h2>Tools</h2>
        <div className="tool-grid">
          {tools.map((t) => (
            <a key={t.id} href={`#${t.route}`} className="tool-card">
              <div className="tool-status" data-status={t.status ?? 'wip'}>
                {t.status ?? 'wip'}
              </div>
              <h3>{t.name}</h3>
              <p>{t.description}</p>
              <div className="tool-meta">v{t.version}</div>
            </a>
          ))}
        </div>
      </section>
    </div>
  );
}
