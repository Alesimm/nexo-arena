import { useState, type ReactNode } from 'react';
import { pick, sample, shuffle, uid } from '../core/rng';
import type { QuizPack, QuizQuestion } from '../core/types';
import { BUILTIN_PACKS } from '../data/content';
import { img, loadAbilities, TAG_LABEL, useChampions, type Champ, type ChampData } from '../data/ddragon';
import { deleteQuizPack, saveQuizPack, useApp } from '../store/store';
import { Avatar, ChampIcon, PlayerPicker, playerName } from '../ui/bits';
import { askConfirm, Btn, cx, Field, Modal, navigate, Panel, Segmented } from '../ui/kit';

interface Question {
  kicker: string;
  prompt: ReactNode;
  /** Pistas que se van destapando; cada pista extra resta un punto. */
  clues?: ReactNode[];
  options: { label: string; champId?: string }[];
  answer: number;
  reveal?: ReactNode;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function censor(text: string, c: Champ): string {
  const words = [c.name, ...c.name.split(/[\s']/).filter((w) => w.length > 2)];
  return words.reduce((t, w) => t.replace(new RegExp(escapeRe(w), 'gi'), '█████'), text);
}

function champOptions(data: ChampData, answer: Champ, n: number, similar = false) {
  const others = data.list.filter((c) => c.id !== answer.id);
  // Con "similar" los distractores comparten clase, para que no sea trivial.
  const near = similar ? others.filter((c) => c.tags[0] === answer.tags[0]) : [];
  const picked = [...sample(near, Math.min(near.length, Math.ceil((n - 1) / 2)))];
  for (const c of shuffle(others)) {
    if (picked.length >= n - 1) break;
    if (!picked.includes(c)) picked.push(c);
  }
  const all = shuffle([answer, ...picked]);
  return { options: all.map((c) => ({ label: c.name, champId: c.id })), answer: all.indexOf(answer) };
}

const reveal = (c: Champ) => (
  <span className="reveal-champ">
    <img src={img.loading(c.id)} alt="" width={90} height={164} />
    <span>
      <strong>{c.name}</strong>
      <em>{c.title}</em>
    </span>
  </span>
);

async function buildQuestions(game: string, data: ChampData | null, packs: QuizPack[], count: number): Promise<Question[]> {
  const pack = packs.find((p) => p.id === game);
  if (pack) {
    return sample(pack.questions, count).map((q) => {
      const order = shuffle(q.options.map((label, i) => ({ label, i })).filter((o) => o.label.trim()));
      return { kicker: pack.name, prompt: <p className="q-text">{q.prompt}</p>, options: order.map((o) => ({ label: o.label })), answer: order.findIndex((o) => o.i === q.answer), reveal: q.note ? <p>{q.note}</p> : undefined };
    });
  }
  if (!data) throw new Error('Este minijuego necesita la lista de campeones y no hay conexión con Data Dragon.');
  const champs = sample(data.list, count);
  if (game === 'quien') {
    return champs.map((c) => ({
      kicker: '¿Quién es?',
      prompt: <p className="q-text">Adivina el campeón con las menos pistas posibles.</p>,
      clues: [
        <span key="a">
          Clase: <b>{c.tags.map((t) => TAG_LABEL[t] ?? t).join(' / ')}</b> · Recurso: <b>{c.partype || 'Ninguno'}</b>
        </span>,
        <span key="b">
          Dificultad <b>{c.info.difficulty}/10</b> · Alcance de ataque <b>{c.stats.attackrange >= 300 ? 'a distancia' : 'cuerpo a cuerpo'}</b>
        </span>,
        <span key="c">
          Título: <b>{c.title}</b>
        </span>,
        <span key="d" className="clue-lore">
          {censor(c.blurb, c)}
        </span>,
      ],
      ...champOptions(data, c, 6, true),
      reveal: reveal(c),
    }));
  }
  if (game === 'titulo') {
    return champs.map((c) => ({ kicker: 'Títulos', prompt: <p className="q-text">¿Qué campeón es «{c.title}»?</p>, ...champOptions(data, c, 4, true), reveal: reveal(c) }));
  }
  if (game === 'recorte') {
    return champs.map((c) => {
      const x = 15 + Math.floor(Math.random() * 70);
      const y = 10 + Math.floor(Math.random() * 60);
      return {
        kicker: 'Recorte misterioso',
        prompt: <div className="q-crop" role="img" aria-label="Recorte ampliado de una ilustración" style={{ backgroundImage: `url(${img.splash(c.id)})`, backgroundPosition: `${x}% ${y}%` }} />,
        ...champOptions(data, c, 4),
        reveal: reveal(c),
      };
    });
  }
  if (game === 'habilidad') {
    const abilities = await loadAbilities(data.version);
    return champs.map((c) => {
      const ab = pick(abilities[c.id] ?? []);
      return {
        kicker: '¿De quién es esta habilidad?',
        prompt: (
          <div className="q-ability">
            <img src={ab.icon} width={72} height={72} alt="" />
            <span>
              <strong>{ab.name}</strong>
              <small>{ab.slot === 'P' ? 'Pasiva' : `Habilidad ${ab.slot}`}</small>
            </span>
          </div>
        ),
        ...champOptions(data, c, 4, true),
        reveal: reveal(c),
      };
    });
  }
  throw new Error('Minijuego desconocido.');
}

function Runner({ title, questions, playerIds, onExit }: { title: string; questions: Question[]; playerIds: string[]; onExit: () => void }) {
  const app = useApp();
  const byId = new Map(app.players.map((p) => [p.id, p]));
  const seats = playerIds.length ? playerIds : ['solo'];
  const [i, setI] = useState(0);
  const [chosen, setChosen] = useState<number | null>(null);
  const [clues, setClues] = useState(1);
  const [scores, setScores] = useState<Record<string, number>>({});
  const done = i >= questions.length;
  const seat = seats[i % seats.length];
  const seatName = playerName(byId.get(seat));

  if (done) {
    const table = seats.map((s) => ({ s, pts: scores[s] ?? 0 })).sort((a, b) => b.pts - a.pts);
    return (
      <Panel title={`${title} · Resultado`}>
        <ol className="podium">
          {table.map((r, idx) => (
            <li key={r.s} className={idx === 0 ? 'first' : undefined}>
              <b>{idx + 1}</b>
              {r.s !== 'solo' && <Avatar player={byId.get(r.s)} size={36} />}
              <strong>{r.s === 'solo' ? 'Tu puntuación' : playerName(byId.get(r.s))}</strong>
              <span>{r.pts} pts</span>
            </li>
          ))}
        </ol>
        <div className="row gap center">
          <Btn kind="primary" onClick={onExit}>
            Volver a los minijuegos
          </Btn>
        </div>
      </Panel>
    );
  }

  const q = questions[i];
  const worth = q.clues ? Math.max(1, q.clues.length - clues + 1) : 1;
  const answer = (idx: number) => {
    if (chosen != null) return;
    setChosen(idx);
    if (idx === q.answer) setScores((s) => ({ ...s, [seat]: (s[seat] ?? 0) + worth }));
  };
  const next = () => {
    setChosen(null);
    setClues(1);
    setI(i + 1);
  };

  return (
    <Panel
      title={`${q.kicker} · ${i + 1} de ${questions.length}`}
      actions={
        <Btn small kind="ghost" onClick={onExit}>
          Salir
        </Btn>
      }
    >
      <div className="quiz">
        <div className="quiz-turn">
          {seat !== 'solo' && <Avatar player={byId.get(seat)} size={34} />}
          <span>
            {seat === 'solo' ? 'Partida en solitario' : <>Turno de <strong>{seatName}</strong></>} · vale {worth} {worth === 1 ? 'punto' : 'puntos'}
          </span>
          <span className="quiz-scores">
            {seats.map((s) => (
              <span key={s} className={cx(s === seat && 'on')}>
                {s === 'solo' ? 'Puntos' : playerName(byId.get(s))}: <b>{scores[s] ?? 0}</b>
              </span>
            ))}
          </span>
        </div>
        {q.prompt}
        {q.clues && (
          <ol className="clues">
            {q.clues.slice(0, clues).map((c, idx) => (
              <li key={idx}>{c}</li>
            ))}
            {chosen == null && clues < q.clues.length && (
              <li className="more">
                <Btn small onClick={() => setClues(clues + 1)}>
                  Otra pista (−1 punto)
                </Btn>
              </li>
            )}
          </ol>
        )}
        <div className={cx('options', q.options.length > 4 && 'six')}>
          {q.options.map((o, idx) => (
            <button key={idx} type="button" disabled={chosen != null} className={cx('option', chosen != null && idx === q.answer && 'right', chosen === idx && idx !== q.answer && 'wrong')} onClick={() => answer(idx)}>
              {o.champId && <ChampIcon id={o.champId} size={34} />}
              <span>{o.label}</span>
            </button>
          ))}
        </div>
        {chosen != null && (
          <div className={cx('quiz-result', chosen === q.answer ? 'ok' : 'ko')} role="status">
            <strong>{chosen === q.answer ? `¡Correcto! +${worth}` : `No era esa. La respuesta: ${q.options[q.answer].label}`}</strong>
            {q.reveal}
            <Btn kind="primary" onClick={next} autoFocus>
              {i + 1 === questions.length ? 'Ver resultado' : 'Siguiente'}
            </Btn>
          </div>
        )}
      </div>
    </Panel>
  );
}

function PackEditor({ pack, onClose }: { pack: QuizPack; onClose: () => void }) {
  const [p, setP] = useState<QuizPack>(pack);
  const patchQ = (id: string, change: Partial<QuizQuestion>) => setP({ ...p, questions: p.questions.map((q) => (q.id === id ? { ...q, ...change } : q)) });
  const valid = p.name.trim() && p.questions.length > 0 && p.questions.every((q) => q.prompt.trim() && q.options.filter((o) => o.trim()).length >= 2 && q.options[q.answer]?.trim());
  return (
    <Modal
      wide
      title="Minijuego personalizado"
      onClose={onClose}
      footer={
        <>
          <Btn kind="ghost" onClick={onClose}>
            Cancelar
          </Btn>
          <Btn
            kind="primary"
            disabled={!valid}
            onClick={() => {
              saveQuizPack(p);
              onClose();
            }}
          >
            Guardar minijuego
          </Btn>
        </>
      }
    >
      <div className="form-grid">
        <Field label="Nombre">
          <input value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} maxLength={50} autoFocus />
        </Field>
        <Field label="Descripción">
          <input value={p.description} onChange={(e) => setP({ ...p, description: e.target.value })} maxLength={120} />
        </Field>
      </div>
      {p.questions.map((q, qi) => (
        <fieldset key={q.id} className="q-edit">
          <legend>
            Pregunta {qi + 1}
            <button type="button" className="icon-btn" aria-label="Eliminar pregunta" onClick={() => setP({ ...p, questions: p.questions.filter((x) => x.id !== q.id) })}>
              ✕
            </button>
          </legend>
          <input value={q.prompt} placeholder="Texto de la pregunta, frase o reto…" aria-label="Pregunta" onChange={(e) => patchQ(q.id, { prompt: e.target.value })} />
          <div className="q-edit-options">
            {q.options.map((o, oi) => (
              <label key={oi} className={cx(q.answer === oi && 'correct')}>
                <input type="radio" name={`ans-${q.id}`} checked={q.answer === oi} onChange={() => patchQ(q.id, { answer: oi })} aria-label={`Marcar la opción ${oi + 1} como correcta`} />
                <input value={o} placeholder={`Opción ${oi + 1}${oi > 1 ? ' (opcional)' : ''}`} aria-label={`Opción ${oi + 1}`} onChange={(e) => patchQ(q.id, { options: q.options.map((x, j) => (j === oi ? e.target.value : x)) })} />
              </label>
            ))}
          </div>
        </fieldset>
      ))}
      <Btn onClick={() => setP({ ...p, questions: [...p.questions, { id: uid(), prompt: '', options: ['', '', '', ''], answer: 0 }] })}>Añadir pregunta</Btn>
      <p className="field-hint">Marca con el círculo cuál es la respuesta correcta. Sirve para frases de campeones, preguntas del grupo, bromas internas o lo que queráis.</p>
    </Modal>
  );
}

const DATA_GAMES = [
  { id: 'quien', name: '¿Quién es?', description: 'Adivina el campeón con pistas progresivas: clase, título e historia. Menos pistas, más puntos.' },
  { id: 'habilidad', name: 'Adivina la habilidad', description: 'Se muestra el icono y el nombre de una habilidad. ¿De qué campeón es?' },
  { id: 'recorte', name: 'Recorte misterioso', description: 'Un trozo ampliado de una ilustración. Reconoce al campeón.' },
  { id: 'titulo', name: 'Títulos', description: '«La Espada Darkin», «el Explorador Veloz»… ¿a quién pertenece cada título?' },
];

export function MinigamesPage() {
  const app = useApp();
  const { data, error } = useChampions();
  const [playerIds, setPlayerIds] = useState<string[]>([]);
  const [rounds, setRounds] = useState(10);
  const [run, setRun] = useState<{ title: string; questions: Question[] } | null>(null);
  const [editing, setEditing] = useState<QuizPack | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [loading, setLoading] = useState<string | null>(null);
  const packs = [...BUILTIN_PACKS, ...app.quizPacks];

  const start = async (id: string, title: string) => {
    setLoading(id);
    setProblem(null);
    try {
      const questions = await buildQuestions(id, data, packs, rounds);
      if (!questions.length) throw new Error('Este minijuego no tiene preguntas.');
      setRun({ title, questions });
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setLoading(null);
    }
  };

  if (run) {
    return <Runner title={run.title} questions={run.questions} playerIds={playerIds} onExit={() => setRun(null)} />;
  }

  return (
    <>
      <header className="page-head">
        <div>
          <h1>Minijuegos</h1>
          <p className="muted">Para los ratos entre partidas: por turnos en la misma pantalla o compartiendo pantalla en la llamada.</p>
        </div>
        <Btn kind="primary" onClick={() => setEditing({ id: uid(), name: '', description: '', questions: [{ id: uid(), prompt: '', options: ['', '', '', ''], answer: 0 }] })}>
          Crear minijuego
        </Btn>
      </header>

      <Panel title="¿Quién juega?">
        {app.players.length > 0 ? <PlayerPicker players={app.players} selected={playerIds} onChange={setPlayerIds} /> : <p className="muted">Sin jugadores registrados se juega en solitario.</p>}
        <div className="row gap center-y wrap">
          <span className="muted">{playerIds.length ? `${playerIds.length} jugadores, por turnos.` : 'Nadie seleccionado: partida en solitario.'}</span>
          <Segmented value={rounds} onChange={setRounds} options={[5, 10, 15].map((n) => ({ value: n, label: `${n} preguntas` }))} />
        </div>
      </Panel>
      {problem && <div className="notice warn">{problem}</div>}
      {error && <div className="notice warn">Sin conexión con Data Dragon: solo están disponibles los minijuegos de preguntas.</div>}

      <h2 className="section-title">Con los campeones del parche actual</h2>
      <div className="card-grid">
        {DATA_GAMES.map((g) => (
          <div key={g.id} className="game-card">
            <h3>{g.name}</h3>
            <p>{g.description}</p>
            <Btn kind="primary" disabled={!data || loading != null} onClick={() => start(g.id, g.name)}>
              {loading === g.id ? 'Preparando…' : 'Jugar'}
            </Btn>
          </div>
        ))}
      </div>

      <h2 className="section-title">Preguntas y packs del grupo</h2>
      <div className="card-grid">
        {packs.map((p) => (
          <div key={p.id} className="game-card">
            <h3>{p.name}</h3>
            <p>{p.description || 'Minijuego personalizado.'}</p>
            <small className="muted">
              {p.questions.length} preguntas{p.builtin ? ' · incluido' : ' · creado por el grupo'}
            </small>
            <div className="row gap">
              <Btn kind="primary" disabled={loading != null} onClick={() => start(p.id, p.name)}>
                Jugar
              </Btn>
              {!p.builtin && (
                <>
                  <Btn onClick={() => setEditing(p)}>Editar</Btn>
                  <Btn kind="danger" onClick={() => void askConfirm(`¿Eliminar el pack «${p.name}»?`, { title: 'Eliminar pack', confirmLabel: 'Eliminar' }).then((ok) => ok && deleteQuizPack(p.id))}>
                    Eliminar
                  </Btn>
                </>
              )}
            </div>
          </div>
        ))}
        <div className="game-card ghost">
          <h3>Predicciones de enfrentamientos</h3>
          <p>Cada jugador pronostica quién gana cada serie de un torneo. Los aciertos suman en su propia clasificación.</p>
          <Btn onClick={() => navigate('torneos')}>Ir a torneos</Btn>
        </div>
        <div className="game-card ghost">
          <h3>Ruletas, dados y retos</h3>
          <p>Ruleta de campeones y roles, draft aleatorio, sorteo de restricciones, dados de desafío y retos de composición.</p>
          <Btn onClick={() => navigate('ruletas')}>Ir a ruletas</Btn>
        </div>
      </div>
      {editing && <PackEditor pack={editing} onClose={() => setEditing(null)} />}
    </>
  );
}
