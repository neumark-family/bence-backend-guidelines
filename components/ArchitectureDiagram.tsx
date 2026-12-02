import './ArchitectureDiagram.css';

// The system at a glance: students' browsers, Cloudflare (static assets, the
// Worker, the database Durable Object, two R2 buckets, the cron trigger),
// Microsoft 365 (Entra ID sign-in, Teams / Graph) and the GitHub deploy.
// Numbered badges match the numbered list printed under the diagram in
// _sections/architecture.mdx. Colours come only from Grove's theme tokens.

interface BoxProps {
  x: number;
  y: number;
  w: number;
  h: number;
  lines: string[];
  strong?: boolean;
}

function Box({ x, y, w, h, lines, strong }: BoxProps) {
  const cx = x + w / 2;
  const first = y + h / 2 - ((lines.length - 1) * 17) / 2 + 5;
  return (
    <g>
      <rect className={strong ? 'rpt-arch__box rpt-arch__box--strong' : 'rpt-arch__box'} x={x} y={y} width={w} height={h} rx={8} />
      {lines.map((t, i) => (
        <text key={t} className={i === 0 ? 'rpt-arch__name' : 'rpt-arch__note'} x={cx} y={first + i * 17} textAnchor="middle">
          {t}
        </text>
      ))}
    </g>
  );
}

function Badge({ x, y, n }: { x: number; y: number; n: number }) {
  return (
    <g>
      <circle className="rpt-arch__badge" cx={x} cy={y} r={11} />
      <text className="rpt-arch__badge-text" x={x} y={y + 4} textAnchor="middle">
        {n}
      </text>
    </g>
  );
}

export default function ArchitectureDiagram() {
  return (
    <figure className="rpt-arch">
      <div className="rpt-arch__scroll">
        <svg viewBox="0 0 900 600" role="img" aria-labelledby="rpt-arch-title rpt-arch-desc">
          <title id="rpt-arch-title">Architecture of the school social app</title>
          <desc id="rpt-arch-desc">
            Students' browsers load app files from Cloudflare Static Assets and call the Worker API. Sign-in goes through
            the school's Microsoft Entra ID. The Worker reads Teams through Microsoft Graph, stores data in a Durable
            Object database in the EU, and keeps uploaded images in a private R2 bucket. A nightly cron trigger exports
            the database to a second R2 bucket. GitHub Actions deploys the Worker after the tests pass.
          </desc>
          <defs>
            <marker id="rpt-arch-head" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0 0 L10 5 L0 10 z" className="rpt-arch__head" />
            </marker>
            <marker id="rpt-arch-head-muted" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0 0 L10 5 L0 10 z" className="rpt-arch__head--muted" />
            </marker>
          </defs>

          {/* groups */}
          <rect className="rpt-arch__group" x={210} y={40} width={410} height={540} rx={12} />
          <text className="rpt-arch__group-label" x={226} y={62}>Cloudflare · Workers Paid · EU data</text>
          <rect className="rpt-arch__group" x={650} y={150} width={230} height={240} rx={12} />
          <text className="rpt-arch__group-label" x={666} y={172}>Microsoft 365 · school</text>

          {/* connections (drawn first so boxes sit on top) */}
          <path className="rpt-arch__line" d="M95 190 V110 H240" markerEnd="url(#rpt-arch-head)" />
          <path className="rpt-arch__line" d="M170 240 H240" markerStart="url(#rpt-arch-head)" markerEnd="url(#rpt-arch-head)" />
          <path className="rpt-arch__line" d="M60 190 V20 H765 V190" markerStart="url(#rpt-arch-head)" markerEnd="url(#rpt-arch-head)" />
          <path className="rpt-arch__line" d="M420 215 H670" markerEnd="url(#rpt-arch-head)" />
          <path className="rpt-arch__line" d="M420 265 H635 V335 H670" markerEnd="url(#rpt-arch-head)" />
          <path className="rpt-arch__line" d="M360 290 V375 H450" markerEnd="url(#rpt-arch-head)" />
          <path className="rpt-arch__line" d="M290 290 V470" markerStart="url(#rpt-arch-head)" markerEnd="url(#rpt-arch-head)" />
          <path className="rpt-arch__line" d="M525 140 V165 H390 V190" markerEnd="url(#rpt-arch-head)" />
          <path className="rpt-arch__line" d="M525 420 V470" markerEnd="url(#rpt-arch-head)" />
          <path className="rpt-arch__line rpt-arch__line--muted" d="M170 505 H195 V275 H240" markerEnd="url(#rpt-arch-head-muted)" />
          <path className="rpt-arch__line rpt-arch__line--muted" d="M60 290 V590 H765 V370" markerEnd="url(#rpt-arch-head-muted)" />

          {/* boxes */}
          <Box x={20} y={190} w={150} h={100} lines={["Students'", 'browsers', 'React app']} strong />
          <Box x={20} y={470} w={150} h={70} lines={['GitHub Actions', 'tests, then deploy']} />
          <Box x={240} y={80} w={180} h={60} lines={['Static Assets', 'HTML · JS · app images']} />
          <Box x={450} y={80} w={150} h={60} lines={['Cron trigger', 'nightly']} />
          <Box x={240} y={190} w={180} h={100} lines={['Worker', 'Hono REST API', 'sign-in · checks']} strong />
          <Box x={450} y={330} w={150} h={90} lines={['Database', 'Durable Object', 'SQLite']} strong />
          <Box x={240} y={470} w={180} h={70} lines={['R2 · media', 'private uploads']} />
          <Box x={450} y={470} w={150} h={70} lines={['R2 · backups', 'kept 35 days']} />
          <Box x={670} y={190} w={190} h={60} lines={['Entra ID', 'school sign-in']} />
          <Box x={670} y={300} w={190} h={70} lines={['Teams', 'via Microsoft Graph']} />

          {/* numbered badges, matching the list under the diagram */}
          <Badge x={167} y={110} n={1} />
          <Badge x={205} y={240} n={2} />
          <Badge x={410} y={20} n={3} />
          <Badge x={545} y={215} n={4} />
          <Badge x={545} y={265} n={5} />
          <Badge x={405} y={375} n={6} />
          <Badge x={290} y={420} n={7} />
          <Badge x={455} y={165} n={8} />
          <Badge x={525} y={445} n={9} />
          <Badge x={195} y={390} n={10} />
          <Badge x={410} y={590} n={11} />
        </svg>
      </div>
      <figcaption className="rpt-arch__caption">
        Solid arrows: live traffic. Dashed: deploys and links that open Teams itself. Numbers match the list below.
      </figcaption>
    </figure>
  );
}
