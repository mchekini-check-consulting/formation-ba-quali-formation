import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Modal } from '../components/Modal'
import { datesSession, lignesActions, sessionsDistinctes } from './actions'
import { Pictogramme } from './Pictogramme'
import { lireActions } from './serviceTableauDeBord'

// SCRUM-282 : bloc « Actions à traiter » du tableau de bord, calculé par le serveur à l'ouverture de la page (sans
// période, RG37). Total = somme des lignes (RG39) ; ligne à 0 masquée, « Tout est à jour » sans action (RG47) ; attente
// discrète puis message simple en cas d'erreur. RG12 : un bouton ouvre la fiche de la session sur le bon onglet si la
// ligne concerne une seule session, sinon une fenêtre qui liste les éléments.

// Ligne d'action : icône, nombre, titre, explication, bouton (aussi utilisée pour « Formations incomplètes »)
export function LigneAction({ action, onClick }) {
  return (
    <li className={`tdb-action${action.urgent ? ' urgent' : ''}`} style={{ '--c': action.couleur, '--f': action.fond }}>
      <span className="tdb-action-ic"><Pictogramme nom={action.icone} /></span>
      <span className="tdb-action-nb">{action.nombre}</span>
      <div className="tdb-action-texte"><b>{action.titre}</b><small>{action.detail}</small></div>
      <button type="button" className="tdb-action-btn" aria-label={`${action.bouton} : ${action.titre}`} onClick={onClick}>
        {action.bouton}<Pictogramme nom="fleche" taille={13} epaisseur={2.2} />
      </button>
    </li>
  )
}

// Fenêtre d'une ligne qui concerne plusieurs sessions : un clic sur un élément ouvre la fiche de sa session
function FenetreActions({ ligne, onOuvrir, onFermer }) {
  return (
    <Modal onFermer={onFermer}>
      <dialog open className="dialog tdb-fenetre" aria-modal="true" aria-labelledby="tdb-fenetre-titre">
        <div className="tdb-fenetre-tete" style={{ '--c': ligne.couleur, '--f': ligne.fond }}>
          <span className="tdb-action-ic"><Pictogramme nom={ligne.icone} /></span>
          <h2 id="tdb-fenetre-titre">{ligne.nombre} {ligne.titre}</h2>
          <button type="button" className="tdb-fenetre-fermer" aria-label="Fermer" onClick={onFermer}><Pictogramme nom="croix" /></button>
        </div>
        <p>Choisissez une ligne pour ouvrir la fiche de la session.</p>
        <ul className="tdb-fenetre-liste">
          {ligne.elements.map((e, i) => (
            <li key={`${e.session.id}-${i}`}>
              <button type="button" onClick={() => onOuvrir(e)}>
                <b>{e.session.intitule}</b>
                <span className="tdb-fenetre-dates">{datesSession(e.session)}</span>
                <span className="tdb-fenetre-detail">{e.nom === e.session.intitule ? e.detail : `${e.nom} · ${e.detail}`}</span>
              </button>
            </li>
          ))}
        </ul>
      </dialog>
    </Modal>
  )
}

// Contenu sous l'en-tête : attente, erreur, « Tout est à jour » ou les lignes
function ListeActions({ etat, lignes, onChoisir }) {
  if (etat === 'chargement') return <p className="tdb-actions-etat">Chargement des actions…</p>
  if (etat === 'erreur') return <p className="tdb-actions-etat erreur" role="alert">Actions indisponibles pour le moment</p>
  if (!lignes.length) {
    return <p className="tdb-a-jour"><Pictogramme nom="valide" taille={18} />Tout est à jour</p>
  }
  return (
    <ul className="tdb-liste">
      {lignes.map((l) => <LigneAction key={l.code} action={l} onClick={() => onChoisir(l)} />)}
    </ul>
  )
}

export function BlocActions() {
  const navigate = useNavigate()
  const [actions, setActions] = useState({ etat: 'chargement', donnees: null })
  const [fenetre, setFenetre] = useState(null)

  useEffect(() => {
    let actif = true
    lireActions()
      .then((donnees) => { if (actif) setActions({ etat: 'ok', donnees }) })
      .catch(() => { if (actif) setActions({ etat: 'erreur', donnees: null }) })
    return () => { actif = false }
  }, [])

  const lignes = lignesActions(actions.donnees)
  const total = lignes.reduce((somme, l) => somme + l.nombre, 0)
  const ouvrir = (element) => navigate(element.lien, { state: { onglet: element.onglet } })
  const choisir = (ligne) => {
    if (sessionsDistinctes(ligne.elements).length === 1) ouvrir(ligne.elements[0])
    else setFenetre(ligne)
  }

  return (
    <section className="tdb-actions" aria-labelledby="tdb-actions-titre" aria-busy={actions.etat === 'chargement'}>
      <div className="tdb-actions-tete">
        <span className="tdb-actions-ic"><Pictogramme nom="info" /></span>
        <div><h2 id="tdb-actions-titre">Actions à traiter</h2><small>Tâches qui demandent votre intervention</small></div>
        {actions.etat === 'ok' && <span className={`tdb-total${total ? '' : ' a-jour'}`} aria-label={`${total} actions`}>{total}</span>}
      </div>
      <ListeActions etat={actions.etat} lignes={lignes} onChoisir={choisir} />
      {fenetre && <FenetreActions ligne={fenetre} onOuvrir={ouvrir} onFermer={() => setFenetre(null)} />}
    </section>
  )
}
