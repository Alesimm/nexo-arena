import { useMemo, useState } from 'react';
import { scoutRiotAccounts, useBridgeValue, type RiotAccountScout } from '../../bridge/client';
import { REGIONS } from '../../core/types';
import { img, type ChampData } from '../../data/ddragon';
import { Btn, cx, Empty } from '../../ui/kit';
import { TIER_COLOR } from '../../core/ranks';
import { formatTier } from './shared';

function extractRiotIds(raw: string): string[] {
  const cleaned = raw
    .replace(/\b(se unió a la sala|joined the lobby|abandonó la sala|left the lobby|entró a la sala)\b/gi, '\n')
    .replace(/:/g, '\n');
  const rx = /([^\s,#\n\r][^#\n\r]{1,24}#[A-Za-z0-9]{2,6})/g;
  const seen = new Set<string>();
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = rx.exec(cleaned)) !== null && out.length < 10) {
    const rid = m[1].trim().replace(/\s+/g, ' ');
    const key = rid.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(rid);
    }
  }
  return out;
}

export function MultiSearchView({
  champs,
  defaultRegion,
  onOpenPlayer,
}: {
  champs: ChampData | null;
  defaultRegion: string;
  onOpenPlayer: (riotId: string, region: string) => void;
}) {
  const roomIds = useBridgeValue((s) => [...(s?.lobby?.players ?? []), ...(s?.champSelect?.myTeam ?? [])].map((p) => p.riotId ?? '').join('\n'));
  const [text, setText] = useState('');
  const [region, setRegion] = useState(defaultRegion);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [queried, setQueried] = useState<string[]>([]);
  const [results, setResults] = useState<Record<string, RiotAccountScout>>({});
  const version = champs?.version ?? null;

  const lobbyIds = useMemo(() => {
    const ids: string[] = [];
    const seen = new Set<string>();
    const push = (rid?: string | null) => {
      if (!rid || !rid.includes('#')) return;
      const k = rid.toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        ids.push(rid);
      }
    };
    roomIds.split('\n').forEach(push);
    return ids.slice(0, 10);
  }, [roomIds]);

  const runMulti = async (ids: string[]) => {
    if (!ids.length) {
      setError('Pega al menos un Riot ID con formato Nombre#TAG (ej. Jugador1#LAS).');
      return;
    }
    setLoading(true);
    setError(null);
    setQueried(ids);
    try {
      const res = await scoutRiotAccounts(
        ids.map((riotId) => ({ riotId })),
        region,
      );
      setResults(res.results);
      if (res.warning) setError(res.warning);
    } catch (e) {
      setError((e as Error).message || 'No se pudo analizar la sala.');
    } finally {
      setLoading(false);
    }
  };

  const resolveChamp = (keyOrId: string) => {
    if (!champs || !keyOrId) return undefined;
    return champs.byKey[keyOrId] ?? champs.list.find((c) => c.id.toLowerCase() === keyOrId.toLowerCase());
  };

  return (
    <div className="trk-search-page">
      <div className="trk-search-card">
        <textarea
          rows={4}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={'Pega aquí el chat de sala o una lista de jugadores:\nJugador1#LAS se unió a la sala\nJugador2#LAS se unió a la sala\n...'}
          aria-label="Lista de jugadores o chat de sala"
        />
        <div className="row gap-s wrap between center-y">
          <div className="row gap-s wrap center-y">
            <select value={region} onChange={(e) => setRegion(e.target.value)} aria-label="Región" className="trk-region-sel" style={{ width: 100 }}>
              {REGIONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
            <Btn kind="primary" disabled={loading} onClick={() => void runMulti(extractRiotIds(text))}>
              {loading ? 'Analizando sala…' : 'Analizar sala'}
            </Btn>
            {lobbyIds.length > 0 && (
              <Btn
                disabled={loading}
                onClick={() => {
                  setText(lobbyIds.join('\n'));
                  void runMulti(lobbyIds);
                }}
              >
                Usar mi sala actual de LoL ({lobbyIds.length})
              </Btn>
            )}
          </div>
          {text && (
            <Btn small kind="ghost" onClick={() => { setText(''); setQueried([]); setResults({}); setError(null); }}>
              Limpiar
            </Btn>
          )}
        </div>
      </div>

      {error && (
        <div className="trk-error" role="alert">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} aria-label="Cerrar aviso">×</button>
        </div>
      )}

      {loading && (
        <div className="trk-loading">
          <span className="spin" aria-hidden="true" />
          <div>
            <strong>Analizando {queried.length} jugadores…</strong>
            <small className="muted block">Consultando clasificatorias, rachas y campeones más jugados.</small>
          </div>
        </div>
      )}

      {!loading && queried.length === 0 && (
        <Empty title="Multibúsqueda de sala (hasta 10 jugadores)">
          <p className="muted">
            Copia y pega los mensajes de «se unió a la sala» del cliente de LoL o escribe varios Riot IDs para comparar sus rangos, victorias y campeones principales lado a lado.
          </p>
        </Empty>
      )}

      {!loading && queried.length > 0 && (
        <div className="trk-multi-grid">
          {queried.map((rid) => {
            const sc = results[rid.toLowerCase()];
            const q = sc?.solo ?? sc?.flex;
            const wr = q && q.wins + q.losses > 0 ? Math.round(q.winrate * 100) : null;
            const tierLbl = q ? formatTier(q.tier, q.rank) : 'Sin rango';
            const top = sc?.topChamps?.slice(0, 3) ?? [];
            const tags: { label: string; tone: 'good' | 'warn' | 'info' }[] = [];
            if (q?.hotStreak) tags.push({ label: 'En racha', tone: 'good' });
            if (wr != null && wr >= 56) tags.push({ label: 'Gana mucho', tone: 'good' });
            else if (wr != null && wr <= 44) tags.push({ label: 'Gana poco', tone: 'warn' });
            if (top[0] && sc?.totalSeasonGames && top[0].play / sc.totalSeasonGames >= 0.4) {
              const ch = resolveChamp(top[0].championKey);
              tags.push({ label: `OTP ${ch?.name ?? top[0].championKey}`, tone: 'info' });
            }
            if (!q) tags.push({ label: 'Sin clasificar', tone: 'info' });

            return (
              <article key={rid} className="trk-multi-card">
                <div className="row between center-y gap-s">
                  <div className="row gap-s center-y" style={{ minWidth: 0 }}>
                    {sc?.profileImageUrl ? (
                      <img src={sc.profileImageUrl} width={38} height={38} alt="" className="trk-avatar" style={{ borderRadius: 10 }} />
                    ) : (
                      <span className="trk-champ-fallback" style={{ width: 38, height: 38, borderRadius: 10 }}>{rid.slice(0, 2).toUpperCase()}</span>
                    )}
                    <div style={{ minWidth: 0 }}>
                      <strong className="trk-ellipsis">{sc?.riotId ?? rid}</strong>
                      <small className="muted block">{sc?.level != null ? `Nivel ${sc.level} · ${region}` : region}</small>
                    </div>
                  </div>
                  <img src={img.rankCrest(q?.tier)} width={32} height={32} alt={tierLbl} />
                </div>

                <div className="row between center-y">
                  <div>
                    <strong style={{ color: q?.tier ? TIER_COLOR[q.tier.toUpperCase()] ?? 'var(--text)' : 'var(--muted)' }}>{tierLbl}</strong>
                    {q && <small className="muted"> · {q.lp} PL</small>}
                  </div>
                  {q && (
                    <small className={cx('trk-wr', wr != null && wr >= 50 ? 'good' : 'bad')}>
                      {wr}% ({q.wins}V-{q.losses}D)
                    </small>
                  )}
                </div>

                {tags.length > 0 && (
                  <div className="row gap-s wrap">
                    {tags.map((t) => (
                      <span key={t.label} className={cx('scout-tag', t.tone)}>
                        {t.label}
                      </span>
                    ))}
                  </div>
                )}

                {top.length > 0 && (
                  <div className="trk-multi-champs">
                    {top.map((c) => {
                      const ch = resolveChamp(c.championKey);
                      return (
                        <span key={c.championKey} className="trk-multi-champ" title={`${ch?.name ?? c.championKey}: ${c.play} partidas (${Math.round(c.winRate * 100)}% de victorias)`}>
                          {version && ch ? (
                            <img src={img.square(version, ch.id)} width={24} height={24} alt={ch.name} />
                          ) : (
                            <i />
                          )}
                          <small>{Math.round(c.winRate * 100)}%</small>
                        </span>
                      );
                    })}
                  </div>
                )}

                <Btn small kind="ghost" onClick={() => onOpenPlayer(sc?.riotId ?? rid, region)}>
                  Ver historial →
                </Btn>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
