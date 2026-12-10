import { useState } from 'react'
import Icone from '../components/Icone'
import { Modal } from '../components/Modal'
import '../styles/modeles.css'
import { cleElement, groupesChoix, ONGLETS_CHOIX } from './regleEnvoi'

// SCRUM-171 : fenêtre « Choisir dans mes modèles », ouverte par-dessus le panneau « Ajouter un envoi » (étape 1).
// Deux onglets (Documents, Questionnaires) avec le nombre d'éléments de la Bibliothèque du centre, « Filtrer par nom »,
// cases à cocher dans les deux onglets. Éléments déjà dans l'étape 1 : cochés, grisés, « Déjà ajouté » (décision BA).
// « Ajouter » (désactivé sans case cochée) rend les éléments cochés à `onAjouter` ; « Annuler » et la croix ferment sans
// rien ajouter.
// Complément SCRUM-172 : `types` ['QUESTIONNAIRE'] quand le panneau est ouvert depuis l'onglet Questionnaires : seul
// l'onglet Questionnaires est affiché (demande de la BA : aucun document ne peut être choisi).
// SCRUM-202 : `unique` (fichier d'une ligne du plan type) : un seul élément peut être coché, bouton « Choisir ».
// SCRUM-278 : `quiz` (onglet Quiz de la fiche session) : un seul onglet « Quiz », la Bibliothèque reçue ne contient que des quiz.
export function FenetreChoixModeles({ bibliotheque, choisis, onAjouter, onFermer, types = null, unique = false, quiz = false }) {
  const onglets = quiz ? [{ type: 'QUESTIONNAIRE', titre: 'Quiz' }] : ONGLETS_CHOIX.filter((o) => !types || types.includes(o.type))
  const [onglet, setOnglet] = useState(onglets[0].type)
  const [filtre, setFiltre] = useState('')
  const [coches, setCoches] = useState([])
  const deja = new Set(choisis.map(cleElement))
  const cles = new Set(coches.map(cleElement))

  const basculer = (e) => setCoches((c) => {
    if (cles.has(cleElement(e))) return c.filter((x) => cleElement(x) !== cleElement(e))
    return unique ? [e] : [...c, e]
  })
  const groupes = groupesChoix(bibliotheque, onglet, filtre, quiz)

  return (
    <Modal onFermer={onFermer}>
      <dialog open className="dialog cm-fenetre" aria-modal="true" aria-labelledby="cm-titre">
        <div className="cm-tete">
          <h2 id="cm-titre">Choisir dans mes modèles</h2>
          <button type="button" className="pa-croix ns-croix" aria-label="Fermer" onClick={onFermer}><Icone nom="x" taille={18} /></button>
        </div>
        <div className="sp-onglets cm-onglets" role="tablist" aria-label="Bibliothèque">
          {onglets.map((o) => (
            <button type="button" role="tab" key={o.type} id={`cm-onglet-${o.type}`} aria-selected={onglet === o.type}
                    aria-controls="cm-liste" className={`sp-onglet${onglet === o.type ? ' actif' : ''}`} onClick={() => setOnglet(o.type)}>
              {o.titre} <span className="sp-onglet-nombre">{bibliotheque.filter((e) => e.type === o.type).length}</span>
            </button>
          ))}
        </div>
        <input type="search" className="inp cm-filtre" placeholder="Filtrer par nom" aria-label="Filtrer par nom" autoComplete="off"
               value={filtre} onChange={(e) => setFiltre(e.target.value)} />
        <div className="cm-liste" id="cm-liste" role="tabpanel" aria-labelledby={`cm-onglet-${onglet}`}>
          {groupes.length === 0 && <p className="cm-vide">Aucun élément ne correspond.</p>}
          {groupes.map((g) => (
            <section key={g.titre} className="cm-groupe" aria-label={g.titre}>
              <h3>{g.titre}</h3>
              <ul>
                {g.elements.map((e) => {
                  const ajoute = deja.has(cleElement(e))
                  return (
                    <li key={cleElement(e)} className={ajoute ? 'cm-deja' : ''}>
                      <label>
                        <input type="checkbox" checked={ajoute || cles.has(cleElement(e))} disabled={ajoute} onChange={() => basculer(e)} />
                        <span className="cm-nom"><b>{e.nom}</b><span>{ajoute ? 'Déjà ajouté' : e.statut}</span></span>
                        {/* Critère 13 (RG-S01) : seuls les documents qui ont une signature, sans envoi en signature ici */}
                        {e.aSigner && <span className="mod-statut-pastille mod-a-signer">À signer</span>}
                      </label>
                    </li>
                  )
                })}
              </ul>
            </section>
          ))}
        </div>
        <div className="foot">
          <button type="button" className="btn btn-line" onClick={onFermer}>Annuler</button>
          <button type="button" className="btn btn-primary" disabled={coches.length === 0} onClick={() => onAjouter(coches)}>
            {unique ? 'Choisir' : coches.length ? `Ajouter (${coches.length})` : 'Ajouter'}
          </button>
        </div>
      </dialog>
    </Modal>
  )
}
