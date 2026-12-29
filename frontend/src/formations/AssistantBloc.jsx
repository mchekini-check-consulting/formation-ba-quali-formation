import { useEffect, useRef, useState } from 'react'
import Icone from '../components/Icone'
import { Modal } from '../components/Modal'
import { pluriel, qFilled, SECTIONS, TILES, visibleQs } from './catalogue'
import ObjectifsPedagogiques from './ObjectifsPedagogiques'
import ProgrammeSequences from './ProgrammeSequences'
import BlocReconnaissance from './Reconnaissance'
import { A_COMPLETER, MODIFIE } from './serviceIA'
import SourceIa from './SourceIa'

// Zone de texte qui grandit avec son contenu (comme dans la maquette)
function ZoneTexte(props) {
  const ref = useRef(null)
  useEffect(() => { const ta = ref.current; ta.style.height = 'auto'; ta.style.height = `${ta.scrollHeight + 4}px` }, [props.value])
  return <textarea ref={ref} {...props} />
}

// Étape de l'assistant : déjà passée, en cours ou à venir
function etatEtape(i, enCours) {
  if (i < enCours) return 'done'
  return i === enCours ? 'now' : ''
}

// RG11 : choix multiples dans une liste, avec des réponses « Autre » libres
function ChoixMultiples({ q, id, valeur, onChange, ouvert, onOuvrir, onFermer, source }) {
  const cur = valeur || []
  const [autre, setAutre] = useState(false)
  const [saisie, setSaisie] = useState('')
  // Le champ « Autre » prend le focus dès qu'il s'affiche
  const champAutre = useRef(null)
  useEffect(() => { if (autre && ouvert) champAutre.current?.focus() }, [autre, ouvert])
  const n = cur.filter((v) => String(v).trim()).length
  const basculer = (o) => onChange(cur.includes(o) ? cur.filter((x) => x !== o) : [...cur, o])
  const ajouterAutre = () => { const v = saisie.trim(); if (v) { onChange([...cur, v]); setSaisie('') } }

  return (
    <div className={`q ${source ? 'ia-propose' : ''}`}>
      <label htmlFor={id}>{q.label}{source}</label>
      <span className="help">Plusieurs choix possibles{q.help ? ` · ${q.help}` : ''}</span>
      <div className="dd">
        <button type="button" className={`dd-trigger ${ouvert ? 'open' : ''}`} id={id} aria-expanded={ouvert} aria-haspopup="listbox" onClick={() => { setAutre(false); if (ouvert) onFermer(); else onOuvrir() }}>
          <span>{n ? `${n} ${pluriel(n, 'choix sélectionné', 'choix sélectionnés')}` : 'Choisir dans la liste'}</span><Icone nom="chev" taille={18} epaisseur={2.4} />
        </button>
        {ouvert && (
          <div className="dd-panel" role="listbox" aria-multiselectable="true" aria-label={q.label}>
            {q.options.map((o) => {
              const on = cur.includes(o)
              return <button type="button" key={o} className="dd-opt" role="option" aria-selected={on} onClick={() => basculer(o)}><span className="box">{on && <Icone nom="check" taille={14} epaisseur={3.2} />}</span>{o}</button>
            })}
            <div className="dd-sep"></div>
            {autre ? (
              <div className="dd-autre">
                <label htmlFor="dd-in">Autre : précisez votre réponse</label>
                <div className="dd-autre-row">
                  <input className="inp" id="dd-in" placeholder="Saisissez votre réponse" autoComplete="off" ref={champAutre} value={saisie} onChange={(e) => setSaisie(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); ajouterAutre() } }} />
                  <button type="button" className="btn btn-primary" onClick={ajouterAutre}><Icone nom="plus" taille={16} epaisseur={2.6} />Ajouter</button>
                </div>
                <span className="help">Vous pouvez ajouter plusieurs réponses, une à la fois.</span>
              </div>
            ) : (
              <button type="button" className="dd-opt dd-other" onClick={() => setAutre(true)}><span className="box plus"><Icone nom="plus" taille={14} epaisseur={2.8} /></span>Autre (précisez)…</button>
            )}
            <div className="dd-foot"><button type="button" className="btn btn-line btn-sm" onClick={onFermer}>Fermer la liste</button></div>
          </div>
        )}
      </div>
      {cur.length > 0 && (
        <ul className="sel">
          {cur.map((v, i) => q.options.includes(v) ? (
            <li className="sel-row" key={`${v}-${i}`}><span className="ck"><Icone nom="check" taille={14} epaisseur={3} /></span><span className="tx">{v}</span>
              <button type="button" className="ms-btn del" aria-label={`Retirer ${v}`} onClick={() => onChange(cur.filter((_, j) => j !== i))}><Icone nom="x" taille={16} epaisseur={2.4} /></button></li>
          ) : (
            <li className="sel-row other" key={`autre-${i}` /* NOSONAR : réponse libre modifiable sans identifiant, la position est la seule clé stable pendant la saisie */}><span className="tag">Autre</span>
              <input className="inp" value={v} placeholder="Précisez…" aria-label="Autre réponse" onChange={(e) => onChange(cur.map((x, j) => (j === i ? e.target.value : x)))} />
              <button type="button" className="ms-btn del" aria-label="Retirer cette réponse" onClick={() => onChange(cur.filter((_, j) => j !== i))}><Icone nom="x" taille={16} epaisseur={2.4} /></button></li>
          ))}
        </ul>
      )}
    </div>
  )
}

// Une question simple : texte, zone de texte, prix ou liste déroulante
function Question({ q, id, valeur, onChange, source }) {
  let ctl
  if (q.kind === 'text') ctl = <input className="inp big" id={id} value={valeur || ''} placeholder={q.ph || ''} onChange={(e) => onChange(e.target.value)} />
  if (q.kind === 'area') ctl = <ZoneTexte className="inp" rows={3} id={id} value={valeur || ''} placeholder={q.ph || ''} onChange={(e) => onChange(e.target.value)} />
  if (q.kind === 'money') ctl = <div className="money"><input id={id} inputMode="decimal" value={valeur || ''} placeholder={q.ph || ''} onChange={(e) => onChange(e.target.value)} /><span>€</span></div>
  if (q.kind === 'select') ctl = (
    <select className="inp big" id={id} value={valeur || ''} onChange={(e) => onChange(e.target.value)}>
      {/* SCRUM-308 (RG5) : le référent handicap repris des Paramètres n'est pas forcément dans la liste */}
      <option value="">Choisir…</option>{[...q.options, ...(valeur && !q.options.includes(valeur) ? [valeur] : [])].map((o) => <option key={o}>{o}</option>)}
    </select>
  )
  return <div className={`q ${source ? 'ia-propose' : ''}`}><label htmlFor={id}>{q.label}{source}</label>{q.help && <span className="help">{q.help}</span>}{ctl}</div>
}

// SCRUM-308, SCRUM-309 : source d'un champ d'un bloc proposé (« Modifié par vous » une fois changé)
function sourceChamp(marques, k) {
  const code = marques?.modifies?.includes(k) ? MODIFIE : marques?.sources[k]
  return code ? <SourceIa code={code} nomSource={marques.nomSource} /> : null
}

// SCRUM-308 : messages de l'IA en haut du bloc : « Proposition de l'IA », ou ce que l'IA ne remplit jamais
function NotesIa({ t, marques, propose }) {
  return (
    <>
      {propose && t.id !== 'programme' && <p className="ia-note propose">✨ Proposition de l’IA : relisez et modifiez si besoin.{t.id === 'objectifs' && sourceChamp(marques, 'objectifs')}</p>}
      {marques && A_COMPLETER[t.id] && <p className="ia-note a-completer">{A_COMPLETER[t.id]}</p>}
    </>
  )
}

// Questions visibles du bloc ; `marques` : bloc proposé par l'IA (source de chaque champ)
function ChampsBloc({ t, form, liste, setListe, marques, progErr, onValeur, onSequences, onObjectifs, programmeIa }) {
  const vals = form.values
  return visibleQs(t, vals, form).map((q) => {
    const id = `w-${q.k}`
    if (q.kind === 'chips') return <ChoixMultiples key={q.k} q={q} id={id} valeur={vals[q.k]} onChange={(v) => onValeur(q.k, v)} ouvert={liste === q.k} onOuvrir={() => setListe(q.k)} onFermer={() => setListe(null)} source={sourceChamp(marques, q.k)} />
    if (q.kind === 'modules') return <ProgrammeSequences key={q.k} q={q} form={form} progErr={progErr} onChange={onSequences} ia={programmeIa} />
    if (q.kind === 'objectifs') return <ObjectifsPedagogiques key={q.k} form={form} onChange={onObjectifs} />
    return <Question key={q.k} q={q} id={id} valeur={vals[q.k]} onChange={(v) => onValeur(q.k, v)} source={sourceChamp(marques, q.k)} />
  })
}

// SCRUM-309 (RG2) : bloc proposé par l'IA : « ✨ Proposer une autre version » (absent si le document n'est plus en
// mémoire) et « ✓ Valider ce bloc » (à la place de « Suivant » ou « Terminer »)
function ActionsIa({ bloc, onAutreVersion, onValider }) {
  const programme = bloc === 'programme' // SCRUM-310 (RG6) : « Valider le programme », sans autre version
  const [enCours, setEnCours] = useState(false)
  const autreVersion = async () => { setEnCours(true); try { await onAutreVersion(bloc) } finally { setEnCours(false) } }
  return (
    <>
      {onAutreVersion && !programme && (
        <button type="button" className="ia-lien" disabled={enCours} aria-busy={enCours} onClick={() => { void autreVersion() }}>
          {enCours ? <span className="ia-tourne" aria-hidden="true"></span> : '✨'} Proposer une autre version
        </button>
      )}
      <button type="button" className="btn btn-primary" disabled={enCours} onClick={onValider}><Icone nom="check" taille={16} epaisseur={2.6} />{programme ? 'Valider le programme' : 'Valider ce bloc'}</button>
    </>
  )
}

const BoutonSuite = ({ dernier, onSuivant, onTerminer }) => (dernier
  ? <button type="button" className="btn btn-primary" onClick={onTerminer}>Terminer</button>
  : <button type="button" className="btn btn-primary" onClick={onSuivant}>Suivant →</button>)

// SCRUM-296 (RG7) : réponses visibles encore vides d'un bloc avec « Enregistrer »
const nbManques = (t, vals, form) => (t.enregistrer ? visibleQs(t, vals, form).filter((q) => !qFilled(q, vals)).length : 0)

// Index (dans TILES) des blocs de « Contenu de la formation », dans l'ordre d'affichage
const BLOCS_CONTENU = TILES.map((t, i) => i).filter((i) => TILES[i].id !== 'programme')

// Assistant : une pop-up par bloc, avec les 3 parties en étapes (renderWiz de la maquette)
// index : bloc affiché ; onAller(i) : changer de bloc ; onFermer : terminer ; progErr : champs du programme en rouge
// onObjectifs(objectifs, modules) : bloc Objectifs (SCRUM-110), les séquences suivent les objectifs modifiés ou supprimés
// marques : SCRUM-308, blocs proposés par l'IA et source de chaque champ (« Proposé · à relire ») ; SCRUM-309 : champs
// modifiés par le gestionnaire (RG5), onValiderBloc(id) et onAutreVersion(id) (promesse ; absent : document oublié) ;
// SCRUM-310 : iaActive et onProposerProgramme() pour « Proposer les séquences avec l'IA »
function AssistantBloc({ form, index, onValeur, onAller, onFermer, progErr, onSequences, onObjectifs, marques = null, onValiderBloc, onAutreVersion, iaActive = false, onProposerProgramme }) {
  const [liste, setListe] = useState(null) // clé de la question à choix multiples ouverte
  const [signale, setSignale] = useState(false) // SCRUM-296 (RG7) : « Enregistrer » cliqué avec des réponses manquantes
  const t = TILES[index], vals = form.values, manques = nbManques(t, vals, form)
  const propose = !!marques?.blocs.includes(t.id)
  // Le programme a sa propre pop-up : titre « Programme », sans les étapes des 3 parties
  const programme = t.id === 'programme'
  // Pagination : les 12 blocs de « Contenu de la formation » (le programme a son propre bouton)
  const pos = BLOCS_CONTENU.indexOf(index), n = BLOCS_CONTENU.length
  const aller = (i) => { setListe(null); setSignale(false); onAller(i) }
  // RG7 : jamais bloquant ; s'il manque des réponses, elles passent en rouge et la pop-up reste ouverte
  const enregistrer = () => { if (manques) setSignale(true); else onFermer() }
  // Échap ferme d'abord la liste ouverte, puis l'assistant
  const fermer = () => { if (liste) setListe(null); else onFermer() }

  return (
    <Modal onFermer={fermer}>
      <dialog open className={`wiz ws${t.sec} ${t.wide ? 'wide' : ''}`} aria-modal="true" aria-labelledby="wt">
        <div className="wiz-head">
          <div className="wiz-top"><h2 id="wt">{programme ? 'Programme' : 'Informations de la formation'}</h2><button type="button" className="close" aria-label="Fermer" onClick={onFermer}><Icone nom="x" taille={18} epaisseur={2.2} /></button></div>
          {!programme && <ol className="steps" aria-label="Étapes">
            {SECTIONS.map((s, i) => (
              <li key={s} className={etatEtape(i, t.sec)}>
                <button type="button" className="step-btn" aria-current={i === t.sec ? 'step' : undefined} onClick={() => aller(TILES.findIndex((x) => x.sec === i))}>
                  <span className="n">{i < t.sec ? <Icone nom="check" taille={14} epaisseur={3} /> : i + 1}</span><span className="sl">{s}</span>
                </button><span className="bar"></span>
              </li>
            ))}
          </ol>}
        </div>
        <div className="wiz-body">
          <div className="wcard">
            <h3>{({ programme: 'Créer un programme', objectifs: 'Objectifs pédagogiques' })[t.id] || t.title}</h3>
            <p className="hint">{t.hint}</p>
            <NotesIa t={t} marques={marques} propose={propose} />
            {t.id === 'suivi'
              ? <BlocReconnaissance form={form} onValeur={onValeur} signale={signale} />
              : <ChampsBloc t={t} form={form} liste={liste} setListe={setListe} marques={propose ? marques : null} progErr={progErr}
                            onValeur={onValeur} onSequences={onSequences} onObjectifs={onObjectifs}
                            programmeIa={{ actif: iaActive, propose, nomSource: marques?.nomSource, onProposer: onProposerProgramme }} />}
          </div>
        </div>
        <div className="wiz-foot">
          {signale && manques > 0
            ? <output className="note err">Enregistré. Il reste {manques} information(s) à compléter.</output>
            : <span className="note">Vos réponses sont gardées automatiquement.</span>}
          <div className="r">
            {!programme && <span className="note">Champ {pos + 1} sur {n}</span>}
            {!programme && pos > 0 && <button type="button" className="btn btn-line" onClick={() => aller(BLOCS_CONTENU[pos - 1])}>← Précédent</button>}
            {t.enregistrer && <button type="button" className="btn btn-outline" onClick={enregistrer}>Enregistrer</button>}
            {propose
              ? <ActionsIa bloc={t.id} onAutreVersion={onAutreVersion} onValider={() => { onValiderBloc(t.id); onFermer() }} />
              : <BoutonSuite dernier={programme || pos >= n - 1} onSuivant={() => aller(BLOCS_CONTENU[pos + 1])} onTerminer={onFermer} />}
          </div>
        </div>
      </dialog>
    </Modal>
  )
}

export default AssistantBloc
