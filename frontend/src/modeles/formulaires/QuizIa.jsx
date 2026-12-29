import { useEffect, useState } from 'react'
import Icone from '../../components/Icone'
import { Modal } from '../../components/Modal'
import '../../formations/formationIa.css'
import { useIaActive } from '../../parametres/useIaActive'
import { genererQuiz, listerFormationsQuiz, NOMBRES_QUESTIONS, questionsARelire, TYPES_QUESTIONS_IA } from './serviceQuizIa'

// SCRUM-311 « Générer un quiz avec l'IA dans la Bibliothèque » : carte du panneau, fenêtre « Générer un quiz avec
// l'IA », bandeau des questions proposées et actions de relecture d'une question (« ✓ Garder », « Modifier »,
// « Supprimer »). Les questions proposées sont marquées `ia` dans le contenu (retiré à l'enregistrement).

const TYPES_QUIZ_IA = [
  ['FIN_FORMATION', '🏁', 'Évaluation des acquis (fin de formation)', 'Une question par objectif au moins. Résultats repris sur l’attestation.'],
  ['FIN_MODULE', '📘', 'Quiz de fin de module', 'Pour vérifier une partie de la formation.'],
]

// RG1 : carte « ✦ Générer avec l'IA » en haut de la colonne de droite (Nouveau quiz, IA activée)
export function CarteQuizIa({ quizIa }) {
  const iaActive = useIaActive()
  if (!quizIa.actif || !iaActive) return null
  return (
    <section className="pv quiz-ia-carte" aria-labelledby="quiz-ia-titre">
      <h2 id="quiz-ia-titre"><span className="ia-ico petit" aria-hidden="true"><Icone nom="etincelles" taille={14} /></span>Générer avec l’IA</h2>
      <p>À partir des objectifs d’une de vos formations.</p>
      <button type="button" className="btn btn-ia" onClick={quizIa.ouvrir}>✨ Générer le quiz</button>
    </section>
  )
}

// RG6 : bandeau des questions proposées, « Tout garder » ; il disparaît quand tout est gardé
export function BandeauQuizIa({ contenu, origine, onToutGarder }) {
  const n = questionsARelire(contenu)
  if (!origine || !n) return null
  return (
    <output className="ia-bandeau quiz-ia-bandeau">
      <span className="ia-ico" aria-hidden="true"><Icone nom="etincelles" taille={20} /></span>
      <span className="ia-t"><b>L’IA a préparé {origine.nombre} questions à partir de la formation « {origine.intitule} »</b>
        <span>Chaque question est reliée à un objectif de la formation. {n} question{n > 1 ? 's' : ''} à relire (marquées d’une barre).</span></span>
      <span className="ia-actions"><button type="button" className="btn btn-ia-line" onClick={onToutGarder}>Tout garder</button></span>
    </output>
  )
}

// RG6 : actions d'une question proposée ; « Modifier » place le curseur dans la question (modification habituelle)
export function ActionsQuestionIa({ numero, onGarder, onSupprimer }) {
  const modifier = () => document.querySelector(`textarea[aria-label="Question ${numero}"]`)?.focus()
  return (
    <p className="quiz-ia-actions">
      <button type="button" className="pm-lien" onClick={onGarder}>✓ Garder</button>
      <button type="button" className="pm-lien" onClick={modifier}>Modifier</button>
      <button type="button" className="pm-lien quiz-ia-supprimer" onClick={onSupprimer}>Supprimer</button>
    </p>
  )
}

// Séquences du module : cases à cocher (titre · objectifs reliés), au moins une
function SequencesModule({ formation, cochees, onCocher }) {
  return (
    <fieldset className="quiz-ia-sequences">
      <legend className="lbl">Séquences du module</legend>
      {formation.sequences.map((s) => (
        <label key={s.id} className="quiz-ia-sequence">
          <input type="checkbox" checked={cochees.includes(s.id)} onChange={(e) => onCocher(s.id, e.target.checked)} />
          <span>{s.titre}{s.objectifs.length > 0 && <small> · Objectif{s.objectifs.length > 1 ? 's' : ''} {s.objectifs.join(', ')}</small>}</span>
        </label>
      ))}
    </fieldset>
  )
}

// Choix de la formation : celles sans objectif sont grisées (RG4)
function ChoixFormation({ formations, valeur, onChoisir }) {
  return (
    <div className="field">
      <label className="lbl" htmlFor="quiz-ia-formation">À partir de quelle formation ?</label>
      <select className="inp" id="quiz-ia-formation" value={valeur ?? ''} onChange={(e) => onChoisir(Number(e.target.value))}>
        <option value="" disabled>Choisir une formation…</option>
        {formations.map((f) => (
          <option key={f.id} value={f.id} disabled={!f.objectifs.length}>
            {f.intitule}{f.objectifs.length ? '' : ' — ajoutez d’abord des objectifs à la formation'}
          </option>
        ))}
      </select>
    </div>
  )
}

// Type de quiz : fin de formation ou fin de module (désactivé sans programme, RG4) ; pas de positionnement (RG3)
function ChoixType({ type, sansProgramme, onType }) {
  return (
    <fieldset className="ia-choix">
      <legend className="lbl">Type de quiz</legend>
      {TYPES_QUIZ_IA.map(([code, icone, titre, aide]) => {
        const desactive = code === 'FIN_MODULE' && sansProgramme
        return (
          <button type="button" key={code} role="radio" aria-checked={type === code} disabled={desactive}
                  className={`ia-option ${type === code ? 'on' : ''}`} onClick={() => onType(code)}>
            <span aria-hidden="true">{icone}</span>
            <span><b>{titre}</b><small>{desactive ? 'La formation n’a pas encore de programme.' : aide}</small></span>
          </button>
        )
      })}
    </fieldset>
  )
}

// Formation choisie au départ (« Préparer le quiz » de « Formation créée ✓ ») ou la première qui a des objectifs
const formationDeDepart = (formations, initiale) => (formations.find((f) => f.id === initiale && f.objectifs.length)
  || formations.find((f) => f.objectifs.length))?.id ?? null

// RG2 : « ✨ Générer un quiz avec l'IA » ; onQuiz(quiz, formation) : le quiz proposé
export function FenetreQuizIa({ formationInitiale = null, onQuiz, onFermer }) {
  const [formations, setFormations] = useState(null)
  const [formation, setFormation] = useState(null)
  const [type, setType] = useState('FIN_FORMATION')
  const [sequences, setSequences] = useState([])
  const [nombre, setNombre] = useState(5)
  const [types, setTypes] = useState('SIMPLES')
  const [enCours, setEnCours] = useState(false)
  const [erreur, setErreur] = useState('')
  useEffect(() => {
    listerFormationsQuiz()
      .then((liste) => { setFormations(liste); setFormation(formationDeDepart(liste, formationInitiale)) })
      .catch((e) => { setFormations([]); setErreur(e.message) })
  }, [formationInitiale])
  const choisie = formations?.find((f) => f.id === formation)
  const choisirFormation = (id) => { setFormation(id); setType('FIN_FORMATION'); setSequences([]); setErreur('') }
  const cocher = (id, coche) => setSequences((l) => (coche ? [...l, id] : l.filter((x) => x !== id)))

  async function generer() {
    if (type === 'FIN_MODULE' && !sequences.length) { setErreur('Cochez au moins une séquence du module.'); return }
    setEnCours(true)
    setErreur('')
    try {
      onQuiz(await genererQuiz({ formation, type, sequences, nombre, types }), choisie)
    } catch (e) {
      setErreur(e.message)
      setEnCours(false)
    }
  }

  return (
    <Modal onFermer={() => { if (!enCours) onFermer() }}>
      <dialog open className="dialog ia-fenetre quiz-ia-fenetre" aria-modal="true" aria-labelledby="quiz-ia-fenetre-titre">
        <h2 id="quiz-ia-fenetre-titre">✨ Générer un quiz avec l’IA</h2>
        {formations === null ? <p>Chargement des formations…</p> : (
          <>
            <ChoixFormation formations={formations} valeur={formation} onChoisir={choisirFormation} />
            {choisie && <ChoixType type={type} sansProgramme={!choisie.sequences.length} onType={(t) => { setType(t); setErreur('') }} />}
            {choisie && type === 'FIN_MODULE' && <SequencesModule formation={choisie} cochees={sequences} onCocher={cocher} />}
            <p className="ia-aide">Le positionnement avant la formation se fait avec le questionnaire « Analyse du besoin et positionnement ».</p>
            <div className="quiz-ia-reglages">
              <div className="field">
                <label className="lbl" htmlFor="quiz-ia-nombre">Nombre de questions</label>
                <select className="inp" id="quiz-ia-nombre" value={nombre} onChange={(e) => setNombre(Number(e.target.value))}>
                  {NOMBRES_QUESTIONS.map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </div>
              <div className="field">
                <label className="lbl" htmlFor="quiz-ia-types">Types de questions</label>
                <select className="inp" id="quiz-ia-types" value={types} onChange={(e) => setTypes(e.target.value)}>
                  {TYPES_QUESTIONS_IA.map(([code, libelle]) => <option key={code} value={code}>{libelle}</option>)}
                </select>
              </div>
            </div>
          </>
        )}
        {erreur && <p className="ia-err" role="alert">{erreur}</p>}
        <div className="foot">
          <button type="button" className="btn btn-line" disabled={enCours} onClick={onFermer}>Annuler</button>
          <button type="button" className="btn btn-ia" disabled={!choisie || enCours} aria-busy={enCours} onClick={() => { void generer() }}>
            {enCours ? <><span className="ia-tourne" aria-hidden="true"></span>L’IA prépare le quiz…</> : '✨ Générer'}
          </button>
        </div>
      </dialog>
    </Modal>
  )
}
