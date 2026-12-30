import type { ReactNode } from 'react';
import type { LcuMatchItem, LcuMeProfile, RiotRankInfo } from '../bridge/client';
import { isRealGame } from '../core/progress';
import { rankLabel } from '../core/ranks';
import { img, type ChampData } from '../data/ddragon';
import { cx, pct } from './kit';
import { FormStrip } from './MatchList';

export function ProfilePicture({ me, champs, size }: { me: Pick<LcuMeProfile, 'riotId' | 'profileIconId'> | null; champs: ChampData | null; size: number }) {
  return me?.profileIconId != null && champs ? (
    <img className="acc-pic" src={img.profileIcon(champs.version, me.profileIconId)} width={size} height={size} alt="" />
  ) : (
    <i className="acc-pic" style={{ width: size, height: size, fontSize: size * 0.42 }} aria-hidden="true">
      {me ? me.riotId.slice(0, 1).toUpperCase() : '+'}
    </i>
  );
}

function Rank({ label, info }: { label: string; info: RiotRankInfo | null }) {
  const games = info ? info.wins + info.losses : 0;
  return (
    <div className="acc-rank">
      <img src={img.rankCrest(info?.tier)} width={56} height={56} alt="" />
      <span>
        <small>{label}</small>
        <strong>{rankLabel(info)}</strong>
        <small>{info ? `${info.wins}V ${info.losses}D · ${pct(info.wins / Math.max(1, games))}` : 'Sin partidas esta temporada'}</small>
      </span>
    </div>
  );
}

/** Cabecera de tu cuenta, igual en Inicio y en Mi perfil: ilustración, nombre y rangos. */
export function AccountHero({ me, champs, art, meta, actions, children }: { me: LcuMeProfile; champs: ChampData | null; art?: string; meta: string; actions?: ReactNode; children?: ReactNode }) {
  const [name, tag] = me.riotId.split('#');
  return (
    <header className="acc">
      {art && <div key={art} className="acc-art" style={{ backgroundImage: `url(${img.splash(art)})` }} aria-hidden="true" />}
      <div className="acc-top">
        <span className="acc-pic-box">
          <ProfilePicture me={me} champs={champs} size={84} />
          {me.level != null && <b>{me.level}</b>}
        </span>
        <div className="acc-name">
          <h1>
            {name}
            {tag && <small>#{tag}</small>}
          </h1>
          <p>{meta}</p>
        </div>
        {actions && <div className="acc-actions">{actions}</div>}
      </div>
      <div className="acc-bottom">
        <Rank label="Solo / Dúo" info={me.solo} />
        <Rank label="Flexible" info={me.flex} />
        {children}
      </div>
    </header>
  );
}

/** Tus cifras en las últimas partidas, en una sola banda. */
export function RecentBand({ matches, className }: { matches: LcuMatchItem[]; className?: string }) {
  const list = matches.filter(isRealGame).slice(0, 20);
  if (!list.length) return null;
  const wins = list.filter((m) => m.win).length;
  const sum = (pick: (m: LcuMatchItem) => number) => list.reduce((s, m) => s + pick(m), 0);
  const mins = sum((m) => m.durationSec) / 60;
  const cells = [
    { label: 'KDA', value: ((sum((m) => m.k) + sum((m) => m.a)) / Math.max(1, sum((m) => m.d))).toFixed(1), hint: `${(sum((m) => m.k) / list.length).toFixed(1)} / ${(sum((m) => m.d) / list.length).toFixed(1)} / ${(sum((m) => m.a) / list.length).toFixed(1)}` },
    { label: 'Súbditos por minuto', value: (sum((m) => m.cs) / mins).toFixed(1), hint: `${Math.round(sum((m) => m.cs) / list.length)} por partida` },
    { label: 'Daño por minuto', value: Math.round(sum((m) => m.damage) / mins).toLocaleString('es'), hint: `${Math.round(sum((m) => m.damage) / list.length).toLocaleString('es')} por partida` },
  ];
  return (
    <section className={cx('band', className)} aria-label="Resumen de tus últimas partidas">
      <div className="band-form">
        <small>{list.length === 1 ? 'Última partida' : `Últimas ${list.length} partidas`}</small>
        <strong>
          {wins}V {list.length - wins}D <em className={wins * 2 >= list.length ? 'up' : 'down'}>{pct(wins / list.length)}</em>
        </strong>
        <FormStrip matches={list} />
      </div>
      {cells.map((c) => (
        <div key={c.label}>
          <small>{c.label}</small>
          <strong>{c.value}</strong>
          <small>{c.hint}</small>
        </div>
      ))}
    </section>
  );
}
