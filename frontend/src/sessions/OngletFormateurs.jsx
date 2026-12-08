import { useEffect, useState } from 'react'
import ErreurChargement from '../components/ErreurChargement'
import Icone from '../components/Icone'
import Modal from '../components/Modal'
import { ConfirmerRetrait, MenuLigne } from './OngletApprenants'
import PanneauFormateur from '../formateurs/PanneauFormateur'
import { LienFormateur } from '../emargement/LienFormateur'
import { messageFichiersNonEnregistres } from '../formateurs/formateurs'
import { detailFormateur, filtrerFormateurs, intervient } from './regleFiche'
import {
  ajouterFormateursSession, formateursSession, initiales, listerFormateurs, retirerFormateurSession,
} from './serviceApi'

const MSG_DERNIER = 'Impossible de retirer le dernier formateur : une session doit garder au moins un formateur.'
const nomComplet = (f) => `${f.prenom} ${f.nom}`

// Panneau « Ajouter des formateurs » (maquettes SCRUM-180_02 à 04) : formateurs du centre pas encore affectés, triés par
// nom (GET /formateurs/), recherche locale sur prénom, nom et statut (sans accents ni casse), cases cochées gardées
// pendant la recherche, sans limite. « + Créer un formateur » ouvre à la place la fenêtre « Nouveau formateur » de la
// SCRUM-119 (mêmes champs, documents, règles et messages), présentée « Créer un formateur » : après l'enregistrement,
// le formateur est ajouté à la session ; « ‹ Retour à la liste » garde les cases cochées.
function PanneauAjout({ titreSession, sousTitre, affectes, onFermer, onAjouter }) {
  const [personnes, setPersonnes] = useState(null)
  const [erreurChargement, setErreurChargement] = useState(null)
  const [recherche, setRecherche] = useState('')
  const [choisis, setChoisis] = useState([])
  const [erreur, setErreur] = useState(null)
  const [envoi, setEnvoi] = useState(false)
  const [creation, setCreation] = useState(false)

  useEffect(() => {
    const deja = new Set(affectes.map((f) => f.id))
    listerFormateurs().then((liste) => setPersonnes(liste.filter((p) => !deja.has(p.id)))).catch(setErreurChargement)
  }, [affectes])

  const basculer = (id) => {
    setErreur(null)
    setChoisis((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]))
  }

  async function ajouter() {
    setEnvoi(true)
    setErreur(null)
    try {
      await onAjouter(choisis)
    } catch (e) {
      setErreur(e.message)
      setEnvoi(false)
    }
  }

  // Après l'enregistrement du formateur (et de ses documents) : ajout à la session. S'il échoue, le formateur reste
  // créé : retour à la liste (où il apparaît désormais) avec un message.
  async function creerPuisAjouter(cree, nonEnregistres = []) {
    const alerte = nonEnregistres.length ? messageFichiersNonEnregistres(cree, nonEnregistres) : null
    try {
      await onAjouter([cree.id], alerte)
    } catch (e) {
      setPersonnes((liste) => [...(liste || []), cree])
      setErreur(`Le formateur « ${nomComplet(cree)} » a été créé, mais n’a pas pu être ajouté à la session : ${e.message}`)
      setCreation(false)
    }
  }

  if (creation) {
    return (
      <PanneauFormateur titre="Créer un formateur" onFermer={onFermer} onCree={creerPuisAjouter}
        sousTitre={`Il sera ajouté à la session « ${titreSession} » après enregistrement`}
        pied={({ enregistrer, envoi: envoiCreation }) => (
          <div className="app-pied-retour">
            <button type="button" className="app-btn app-btn-secondaire app-retour" onClick={() => setCreation(false)}>‹ Retour à la liste</button>
            <button type="button" className="app-btn app-btn-secondaire" onClick={onFermer}>Annuler</button>
            <button type="button" className="app-btn app-btn-principal" onClick={enregistrer} disabled={envoiCreation}>Enregistrer et ajouter</button>
          </div>
        )} />
    )
  }

  const affichees = personnes ? filtrerFormateurs(personnes, recherche) : []
  let vide = null
  if (personnes?.length === 0) vide = 'Tous les formateurs du centre interviennent déjà sur cette session.'
  else if (personnes && affichees.length === 0) vide = `Aucun formateur ne correspond à « ${recherche.trim()} ».`
  return (
    <Modal onFermer={onFermer} classeFond="pa-fond">
      <dialog open className="pa oa-panneau" aria-modal="true" aria-labelledby="of-ajout">
        <div className="pa-tete">
          <div>
            <h2 id="of-ajout">Ajouter des formateurs</h2>
            <p className="sub">{sousTitre}</p>
          </div>
          <button type="button" className="pa-croix ns-croix" aria-label="Fermer" onClick={onFermer}><Icone nom="x" taille={18} /></button>
        </div>
        <div className="pa-corps">
          {personnes === null
            ? (erreurChargement ? <ErreurChargement erreur={erreurChargement} /> : <p className="chargement">Chargement des formateurs…</p>)
            : (
              <div className="ns-choix">
                <div className="ns-choix-haut">
                  <span className="ns-recherche">
                    <input type="search" className="inp" placeholder="Rechercher un formateur"
                      aria-label="Rechercher un formateur" value={recherche} autoComplete="off" autoFocus
                      onChange={(e) => setRecherche(e.target.value)} />
                    {recherche && (
                      <button type="button" className="ns-effacer" aria-label="Effacer la recherche" onClick={() => setRecherche('')}>
                        <Icone nom="x" taille={16} epaisseur={2.6} />
                      </button>
                    )}
                  </span>
                  <span className="ns-compteur">{choisis.length} {choisis.length > 1 ? 'sélectionnés' : 'sélectionné'}</span>
                </div>
                <ul className="ns-personnes" aria-label="Formateurs du centre">
                  {affichees.map((p) => (
                    <li key={p.id} className={choisis.includes(p.id) ? 'on' : ''}>
                      <label>
                        <span className={`ns-avatar oa-av oa-av${p.id % 6}`} aria-hidden="true">{initiales(p)}</span>
                        <span className="ns-nom"><b>{nomComplet(p)}</b><span>{detailFormateur(p)}</span></span>
                        <input type="checkbox" checked={choisis.includes(p.id)} onChange={() => basculer(p.id)} />
                      </label>
                    </li>
                  ))}
                  {vide && <li className="ns-vide">{vide}</li>}
                </ul>
              </div>
            )}
          {erreur && <p className="errtxt ns-erreur" role="alert">{erreur}</p>}
          <div className="oa-absent">
            <span>Un formateur absent de la liste ?</span>
            <button type="button" className="btn btn-line oa-creer" onClick={() => { setErreur(null); setCreation(true) }}>+ Créer un formateur</button>
          </div>
        </div>
        <div className="pa-pied">
          <button type="button" className="btn btn-line" onClick={onFermer}>Annuler</button>
          <button type="button" className="btn btn-primary" disabled={envoi || choisis.length === 0} onClick={ajouter}>
            {choisis.length ? `Ajouter (${choisis.length})` : 'Ajouter'}
          </button>
        </div>
      </dialog>
    </Modal>
  )
}

// SCRUM-180 (pas de maquette jointe : style de l'onglet Apprenants, SCRUM-179, choix de la BA) : onglet Formateurs de la
// fiche session. Une ligne par formateur (« Intervient » : durée et dates de la session), ajout sans limite, retrait
// confirmé (jamais le dernier formateur). `session` : la fiche (dates, nombre de jours) ; `onModifie` : relit la fiche.
export function OngletFormateurs({ session, onModifie, lectureSeule = false }) {
  const [formateurs, setFormateurs] = useState(null)
  const [erreurChargement, setErreurChargement] = useState(null)
  const [message, setMessage] = useState(null)
  const [aRetirer, setARetirer] = useState(null)
  const [envoi, setEnvoi] = useState(false)
  const [panneau, setPanneau] = useState(false)

  useEffect(() => {
    formateursSession(session.id).then((r) => setFormateurs(r.formateurs)).catch(setErreurChargement)
  }, [session.id])

  function demanderRetrait(formateur) {
    // CA3 : le dernier formateur ne peut pas être retiré
    if (formateurs.length <= 1) { setMessage(MSG_DERNIER); return }
    setMessage(null)
    setARetirer(formateur)
  }

  async function retirer() {
    setEnvoi(true)
    try {
      setFormateurs((await retirerFormateurSession(session.id, aRetirer.id)).formateurs)
      onModifie()
    } catch (e) {
      setMessage(e.message)
    } finally {
      setEnvoi(false)
      setARetirer(null)
    }
  }

  // `alerte` : fichiers d'un formateur créé depuis le panneau qui n'ont pas pu être enregistrés (SCRUM-119)
  async function ajouter(ids, alerte = null) {
    setFormateurs((await ajouterFormateursSession(session.id, ids)).formateurs)
    setPanneau(false)
    setMessage(alerte)
    onModifie()
  }

  if (!formateurs) {
    return (
      <div className="card fs-vide">
        {erreurChargement ? <ErreurChargement erreur={erreurChargement} /> : <p className="chargement">Chargement des formateurs…</p>}
      </div>
    )
  }
  const { duree, dates } = intervient(session)
  return (
    <section className="card oa-carte" aria-labelledby="of-titre">
      <div className="oa-tete">
        <h2 id="of-titre">Formateurs <span className="oa-places">· {formateurs.length}</span></h2>
        {!lectureSeule && (
          <button type="button" className="btn btn-primary oa-ajouter" onClick={() => { setMessage(null); setPanneau(true) }}>
            <Icone nom="plus" taille={16} epaisseur={2.4} />Ajouter des formateurs
          </button>
        )}
      </div>
      {message && <p className="oa-message" role="alert">{message}</p>}
      <table className="oa-table">
        <thead>
          <tr><th scope="col" aria-label="Initiales" /><th scope="col">Nom</th><th scope="col">Intervient</th><th scope="col" aria-label="Actions" /></tr>
        </thead>
        <tbody>
          {formateurs.map((f) => (
            <tr key={f.id}>
              <td className="oa-col-avatar"><span className={`ns-avatar ns-av${f.id % 5} oa-avatar`} aria-hidden="true">{initiales(f)}</span></td>
              <td><b>{nomComplet(f)}</b><span>{f.email}</span></td>
              <td><b>{duree}</b><span>{dates}</span></td>
              <td className="oa-col-actions oa-col-actions--liens">
                {/* « Renvoyer le lien », « Copier le lien », un petit trait, puis « ⋯ », sur une ligne, à droite */}
                {/* SCRUM-32 : session annulée : ni lien d'émargement, ni retrait */}
                {!lectureSeule && (
                  <div className="oa-actions-liens">
                    <LienFormateur sessionId={session.id} formateur={f} onMessage={setMessage} />
                    <span className="oa-separateur" aria-hidden="true" />
                    <MenuLigne apprenant={f} onRetirer={demanderRetrait} />
                  </div>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {aRetirer && <ConfirmerRetrait apprenant={aRetirer} envoi={envoi} onAnnuler={() => setARetirer(null)} onOk={retirer} />}
      {panneau && (
        <PanneauAjout titreSession={session.formation_intitule} sousTitre={`${session.formation_intitule} · ${dates}`} affectes={formateurs} onFermer={() => setPanneau(false)}
          onAjouter={ajouter} />
      )}
    </section>
  )
}
