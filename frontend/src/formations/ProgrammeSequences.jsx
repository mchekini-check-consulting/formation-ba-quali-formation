import { useState } from 'react'
import Icone from '../components/Icone'
import { controlesObjectifs, dureeSequences, ecartDuree, filled, fmt, lettre, modaliteSequence, modDone, num, objectifsSequence, objList, SEQ_EVAL, SEQ_MODES } from './catalogue'

const R = <span className="req">*</span>

// SCRUM-110 (RG-110-7) : « CONTRÔLES DU PROGRAMME », orange et non bloquants, et en vert ce qui va bien ;
// SCRUM-310 (RG4, RG5) : durée totale des séquences comparée à celle de la formation (RG21)
function ControlesProgramme({ form }) {
  const mods = form.values.modules || [], c = controlesObjectifs(form.values), ecart = ecartDuree(form.values, form.duree)
  const alertes = []
  if (c.aucunObjectif) alertes.push('Aucun objectif pédagogique saisi.')
  c.objectifsSansSequence.forEach((l) => alertes.push(`L'objectif ${l} n'est travaillé dans aucune séquence.`))
  c.sequencesSansObjectif.forEach((n) => alertes.push(`La séquence ${n} n'est reliée à aucun objectif.`))
  if (ecart) alertes.push(`${ecart}.`)
  const reussis = []
  if (mods.length && !c.aucunObjectif && !c.objectifsSansSequence.length) reussis.push('Chaque objectif est relié à au moins une séquence')
  if (mods.length && num(form.duree) && !ecart) reussis.push(`Durée totale : ${fmt(dureeSequences(form.values))} h = durée de la formation`)
  return (
    <div className="seq-ctl">
      <h4>Contrôles du programme</h4>
      {alertes.map((a) => <p className="seq-al warn" key={a}><Icone nom="alert" taille={16} />{a}</p>)}
      {reussis.map((r) => <p className="seq-al ok" key={r}><Icone nom="check" taille={16} epaisseur={3} />{r}</p>)}
    </div>
  )
}

// SCRUM-310 (RG1, RG2) : « ✨ Proposer les séquences avec l'IA » à côté de « Ajouter une séquence » (programme vide)
function BoutonProgrammeIa({ objectifs, duree, onProposer }) {
  const [enCours, setEnCours] = useState(false)
  let raison = ''
  if (!objectifs) raison = 'Saisissez d’abord les objectifs'
  else if (!duree) raison = 'Indiquez d’abord la durée de la formation'
  const proposer = async () => { setEnCours(true); try { await onProposer() } finally { setEnCours(false) } }
  return (
    <>
      <button type="button" className="btn btn-ia-line" disabled={!!raison || enCours} aria-busy={enCours} title={raison || undefined}
              aria-describedby={raison ? 'prog-ia-raison' : undefined} onClick={() => { void proposer() }}>
        {enCours ? <><span className="ia-tourne" aria-hidden="true"></span>L’IA prépare le programme…</> : '✨ Proposer les séquences avec l’IA'}
      </button>
      {raison && <span className="help" id="prog-ia-raison">{raison}</span>}
    </>
  )
}

// SCRUM-310 (RG3) : message violet au-dessus des séquences proposées
function messageProgrammeIa(n, nomSource) {
  return `L’IA a découpé le programme${nomSource ? ` de « ${nomSource} »` : ''} en ${n} séquence${n > 1 ? 's' : ''} et les a reliées à vos objectifs.`
}

// Une séquence du programme (RG18) : titre, durée, objectifs reliés (SCRUM-110), modalité, contenu, méthodes, supports et
// évaluation ; SCRUM-310 : bordure violette tant que le programme proposé par l'IA n'est pas validé
function CarteSequence({ m, i, objs, propose, err, liste, maj, cocher, supprimer }) {
  const fait = modDone(m), lies = objectifsSequence(m, objs)
  const champ = (k, props = {}) => <input className={`inp${err(m, k)}`} data-mf={k} value={m[k] || ''} onChange={(e) => maj(i, k, e.target.value)} {...props} />
  return (
      <div className={`seq ${fait ? 'ok' : ''} ${propose ? 'ia' : ''}`} id={`seq-${i}`}>
        <div className="seq-head">
          <span className="modn">{fait ? <Icone nom="check" taille={14} epaisseur={3} /> : i + 1}</span><b>Séquence {i + 1}</b>
          {m.seq && <span className="seq-sub">{m.seq}</span>}
          <span className="seq-h">{m.duree ? `${fmt(num(m.duree))} h` : ''}</span>
          <button type="button" className="ms-btn del" aria-label={`Supprimer la séquence ${i + 1}`} onClick={() => supprimer(i)}><Icone nom="trash" taille={16} /></button>
        </div>
        {/* SCRUM-110 : étiquettes des objectifs reliés */}
        <div className="obj-tags">
          {lies.length
            ? lies.map((k) => <span className="obj-tag" key={k}>{lettre(k)} · {objs[k]}</span>)
            : <span className="obj-tag no">Aucun objectif relié</span>}
        </div>
        {/* RG18 : titre, durée, modalité, contenu, méthodes obligatoires ; supports et évaluation facultatifs */}
        <div className="seq-grid">
          <label className="c2"><span className="lt">Titre de la séquence {R}</span>{champ('seq', { placeholder: 'Ex. : Recueillir les besoins' })}</label>
          <label><span className="lt">Durée (heures) {R}</span>{champ('duree', { inputMode: 'decimal', placeholder: 'Ex. : 3,5' })}</label>
          {/* RG-110-6 : 0, 1 ou plusieurs objectifs, facultatif */}
          <fieldset className="c3 obj-choix">
            <legend>Objectif(s) de la formation travaillé(s)</legend>
            <p>Facultatif, mais une séquence sans objectif sera signalée.</p>
            {objs.length
              ? objs.map((o, k) => (
                <label className="obj-cb" key={o}><input type="checkbox" checked={lies.includes(k)} onChange={(e) => cocher(i, k, e.target.checked)} /><span>{lettre(k)} · {o}</span></label>
              ))
              : <p>Ajoutez d'abord des objectifs à la formation pour pouvoir les relier à cette séquence.</p>}
          </fieldset>
          <label><span className="lt">Modalité {R}</span>{liste(i, 'modalite', SEQ_MODES, m.modalite, 'Choisir…')}</label>
          <label className="c3"><span className="lt">Contenu abordé {R}</span>
            <textarea className={`inp${err(m, 'contenu')}`} rows={2} data-mf="contenu" value={m.contenu || ''} placeholder="Les notions et points traités dans la séquence" onChange={(e) => maj(i, 'contenu', e.target.value)} /></label>
          <label><span className="lt">Méthodes et activités {R}</span>{champ('activites', { placeholder: 'Ex. : jeux de rôle, étude de cas' })}</label>
          <label><span className="lt">Supports utilisés <span className="opt">facultatif</span></span><input className="inp" value={m.supports || ''} placeholder="Ex. : fiche outil, vidéo" onChange={(e) => maj(i, 'supports', e.target.value)} /></label>
          <label><span className="lt">Évaluation de la séquence <span className="opt">facultatif</span></span>{liste(i, 'evalseq', SEQ_EVAL, m.evalseq, 'Choisir…', false)}</label>
        </div>
      </div>
  )
}

// Séquences du programme dans l'assistant (RG16 à RG22). progErr : les champs obligatoires vides passent en rouge.
// SCRUM-110 : chaque séquence coche 0, 1 ou plusieurs objectifs de la formation (m.objectifs : libellés).
// SCRUM-310 : `ia` : { actif (IA activée), propose (programme à relire), nomSource, onProposer() }
function ProgrammeSequences({ q, form, progErr, onChange, ia = null }) {
  const mods = form.values.modules || [], objs = objList(form.values)

  const maj = (i, champ, valeur) => onChange(mods.map((m, j) => (j === i ? { ...m, [champ]: valeur } : m)))
  // RG-110-6 : cocher ou décocher un objectif (les objectifs restent dans l'ordre des lettres)
  const cocher = (i, k, coche) => {
    const actuels = objectifsSequence(mods[i], objs)
    maj(i, 'objectifs', objs.filter((_, j) => (j === k ? coche : actuels.includes(j))))
  }
  // RG20 : la modalité proposée suit celle de la formation
  const ajouter = () => {
    onChange([...mods, { seq: '', objectifs: [], contenu: '', duree: '', modalite: modaliteSequence(form.modalite), activites: '', supports: '', evalseq: '' }])
    setTimeout(() => { const champs = document.querySelectorAll('[data-mf="seq"]'); const d = champs[champs.length - 1]; if (d) { d.focus(); d.scrollIntoView?.({ block: 'center' }) } }, 0)
  }
  const supprimer = (i) => onChange(mods.filter((_, j) => j !== i))

  const err = (m, k) => (progErr && !filled(m[k]) ? ' err' : '')
  const liste = (i, champ, options, cur, texte, obligatoire = true) => (
    <select className={`inp${obligatoire ? err({ [champ]: cur }, champ) : ''}`} data-mf={champ} value={cur || ''} onChange={(e) => maj(i, champ, e.target.value)}>
      <option value="">{texte}</option>
      {options.map((o) => <option key={o}>{o}</option>)}
      {cur && !options.includes(cur) && <option>{cur}</option>}
    </select>
  )

  return (
    <div className="q">
      <span className="ql">{q.label}</span>
      <span className="help">{q.help}</span>
      <div className="mods">
        {mods.length === 0 && <p className="seq-empty">Aucune séquence pour l'instant.</p>}
        {ia?.propose && mods.length > 0 && (
          <p className="ia-note propose ia-prog"><span className="ia-ico petit" aria-hidden="true"><Icone nom="etincelles" taille={14} /></span>{messageProgrammeIa(mods.length, ia.nomSource)}</p>
        )}
        {mods.map((m, i) => (
          <CarteSequence key={i /* NOSONAR : séquence modifiable sans identifiant, la position est la seule clé stable pendant la saisie */}
            m={m} i={i} objs={objs} propose={!!ia?.propose} err={err} liste={liste} maj={maj} cocher={cocher} supprimer={supprimer} />
        ))}
        <div className="seq-actions">
          <button type="button" className="btn btn-outline seq-add" onClick={ajouter}><Icone nom="plus" taille={16} epaisseur={2.4} />Ajouter une séquence</button>
          {ia?.actif && mods.length === 0 && <BoutonProgrammeIa objectifs={objs.length > 0} duree={num(form.duree) > 0} onProposer={ia.onProposer} />}
        </div>
        <ControlesProgramme form={form} />
      </div>
    </div>
  )
}

export default ProgrammeSequences
