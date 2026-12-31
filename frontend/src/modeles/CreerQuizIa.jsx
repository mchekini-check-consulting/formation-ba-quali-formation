import '../formations/formationIa.css'
import { NOMBRES_QUESTIONS } from './formulaires/serviceQuizIa'
import { DEPART_IA } from './reglesQuizIaFormation'

// SCRUM-312 « Générer un quiz avec l'IA depuis « Créer un document » d'une formation » : option « ✦ Avec l'IA » du point
// de départ (Quiz seulement), ses champs (nombre de questions, moment, séquences du module) et la génération, qui
// ouvre l'éditeur du nouveau quiz de la formation (rien n'est créé avant « Enregistrer », RG-M33). Réutilise la
// génération et la relecture de SCRUM-311.

const MOMENTS = [['FIN_FORMATION', 'Fin de formation (évaluation des acquis)'], ['FIN_MODULE', 'Fin de module']]

// Option « ✦ Avec l'IA, à partir des objectifs de la formation » (RG1) ; grisée sans objectif (RG5)
export function OptionIa({ ia, depart, onChoisir }) {
  if (!ia.visible) return null
  const desactive = !ia.possible
  return (
    <label className={`crd-depart crd-depart-ia${depart === DEPART_IA ? ' on' : ''}`}>
      <input type="radio" name="crd-depart" value={DEPART_IA} checked={depart === DEPART_IA} disabled={desactive}
        onChange={() => onChoisir(DEPART_IA)} />
      <b>✦ Avec l’IA, à partir des objectifs de la formation</b>
      {desactive && ia.formation
        ? <span className="crd-aide crd-aide-ia-refus">Ajoutez d’abord des objectifs à la formation.</span>
        : <span className="crd-aide">Une question au moins par objectif. Vous relisez avant d’enregistrer.</span>}
    </label>
  )
}

// Champs de l'option IA (RG4) : nombre de questions, moment ; « Fin de module » : séquences à cocher (au moins une)
export function ChampsQuizIa({ formation, reglages, erreur, onReglages }) {
  const { nombre, moment, sequences } = reglages
  const sansProgramme = !formation.sequences.length
  const cocher = (id, coche) => onReglages({ sequences: coche ? [...sequences, id] : sequences.filter((x) => x !== id) })
  return (
    <>
      <div className="crd-ia-reglages">
        <div className="field">
          <label htmlFor="crd-ia-nombre">Nombre de questions</label>
          <select id="crd-ia-nombre" value={nombre} onChange={(e) => onReglages({ nombre: Number(e.target.value) })}>
            {NOMBRES_QUESTIONS.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="crd-ia-moment">Moment</label>
          <select id="crd-ia-moment" value={moment} onChange={(e) => onReglages({ moment: e.target.value })}>
            {MOMENTS.map(([code, libelle]) => (
              <option key={code} value={code} disabled={code === 'FIN_MODULE' && sansProgramme}>
                {libelle}{code === 'FIN_MODULE' && sansProgramme ? ' — la formation n’a pas de programme' : ''}
              </option>
            ))}
          </select>
        </div>
      </div>
      {moment === 'FIN_MODULE' && (
        <fieldset className="quiz-ia-sequences">
          <legend className="crd-libelle">Séquences du module</legend>
          {formation.sequences.map((s) => (
            <label key={s.id} className="quiz-ia-sequence">
              <input type="checkbox" checked={sequences.includes(s.id)} onChange={(e) => cocher(s.id, e.target.checked)} />
              <span>{s.titre}{s.objectifs.length > 0 && <small> · Objectif{s.objectifs.length > 1 ? 's' : ''} {s.objectifs.join(', ')}</small>}</span>
            </label>
          ))}
        </fieldset>
      )}
      {erreur && <p className="mod-erreur" role="alert">{erreur}</p>}
    </>
  )
}
