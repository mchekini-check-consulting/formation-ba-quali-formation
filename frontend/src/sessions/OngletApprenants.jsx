import { useEffect, useRef, useState } from 'react'
import ErreurChargement from '../components/ErreurChargement'
import Icone from '../components/Icone'
import Modal from '../components/Modal'
import PanneauApprenant from '../apprenants/PanneauApprenant'
import { FenetreApprenantAjoute } from './FenetreApprenantAjoute'
import { FenetreDestinataires } from './FenetreDestinataires'
import { fenetreUtile, messageRetrait, noteHistorique, textesRetrait } from './regleArrivee'
import { detailApprenant, filtrerApprenants, inscritVia, placesRestantes, resumePlaces } from './regleFiche'
import {
  ajouterApprenantsSession, apercuRetrait, apprenantsSession, envoisSession, initiales, listerApprenants, retirerApprenantSession,
} from './serviceApi'

const MSG_DERNIER = 'Impossible de retirer le dernier apprenant : une session doit garder au moins un apprenant.'
const msgTrop = (n, restantes) =>
  `Trop d’apprenants : ${n} cochés pour ${restantes} ${restantes > 1 ? 'places restantes' : 'place restante'}.`
const nomComplet = (a) => `${a.prenom} ${a.nom}`

// Menu ⋯ d'une ligne : « Retirer de la session » (maquette SCRUM-179_02). Se ferme au clic ailleurs ou sur Échap ; un
// seul menu ouvert à la fois (ouvrir un autre menu est un clic ailleurs). Maquette M1 (onglet Apprenants) : bouton bordé
// (`classe`) et icône de corbeille devant « Retirer de la session » (`corbeille`).
export function MenuLigne({ apprenant, onRetirer, classe = '', corbeille = false }) {
  const [ouvert, setOuvert] = useState(false)
  const zone = useRef(null)
  useEffect(() => {
    if (!ouvert) return undefined
    const fermer = (e) => { if (e.type === 'keydown' ? e.key === 'Escape' : !zone.current?.contains(e.target)) setOuvert(false) }
    document.addEventListener('mousedown', fermer)
    document.addEventListener('keydown', fermer)
    return () => { document.removeEventListener('mousedown', fermer); document.removeEventListener('keydown', fermer) }
  }, [ouvert])
  return (
    <div className="oa-menu" ref={zone}>
      <button type="button" className={`oa-points ${classe}`.trim()} aria-label={`Actions pour ${nomComplet(apprenant)}`} aria-haspopup="menu" aria-expanded={ouvert}
              onClick={() => setOuvert((o) => !o)}>
        <Icone nom="dots" taille={20} />
      </button>
      {ouvert && (
        <div className="oa-liste" role="menu">
          <button type="button" role="menuitem" onClick={() => { setOuvert(false); onRetirer(apprenant) }}>
            {corbeille && <Icone nom="trash" taille={15} />}Retirer de la session
          </button>
        </div>
      )}
    </div>
  )
}

// Fenêtre « Retirer … de la session ? » (maquette SCRUM-179_03). SCRUM-199 (maquette 199_6) : `apercu` = ce que le
// retrait change aux envois à venir (null tant qu'il n'est pas chargé, ou s'il n'a pas pu l'être)
export function ConfirmerRetrait({ apprenant, envoi, apercu = null, onAnnuler, onOk }) {
  const nom = nomComplet(apprenant)
  const textes = textesRetrait(apercu, apprenant.prenom)
  return (
    <Modal onFermer={onAnnuler}>
      <dialog open className="dialog oa-dialogue" aria-modal="true" aria-labelledby="oa-retrait">
        <div className="oa-dialogue-tete">
          <h2 id="oa-retrait">Retirer {nom} de la session ?</h2>
          <button type="button" className="oa-croix" aria-label="Fermer" onClick={onAnnuler}><Icone nom="x" taille={18} /></button>
        </div>
        {textes.length === 0 && <p>{nom} ne fera plus partie de cette session.</p>}
        {textes.map((t) => (
          <p key={t.texte || t.fort}>{t.fort ? <>{t.avant}<b>{t.fort}</b>{t.apres}</> : t.texte}</p>
        ))}
        <div className="foot">
          <button type="button" className="btn btn-line" onClick={onAnnuler}>Annuler</button>
          <button type="button" className="btn btn-primary" disabled={envoi} onClick={onOk} autoFocus>{envoi ? 'Retrait…' : 'Retirer'}</button>
        </div>
      </dialog>
    </Modal>
  )
}

// Panneau « Ajouter des apprenants » (maquettes SCRUM-179_04 et 05) : apprenants du centre pas encore inscrits, triés par
// nom (GET /apprenants/), filtrés au fil de la saisie (prénom, nom, entreprise ; sans accents ni casse), cases cochées
// gardées pendant la recherche, blocage au-delà des places restantes. « + Créer un apprenant » ouvre, à la place du
// panneau, la fenêtre « Nouvel apprenant » de la SCRUM-112 telle quelle : après son enregistrement, l'apprenant est
// inscrit ; « Annuler » revient à la liste sans perdre les cases cochées.
export function PanneauAjout({ titreSession, donnees, onFermer, onAjouter }) {
  const [personnes, setPersonnes] = useState(null)
  const [erreurChargement, setErreurChargement] = useState(null)
  const [recherche, setRecherche] = useState('')
  const [choisis, setChoisis] = useState([])
  const [erreur, setErreur] = useState(null)
  const [envoi, setEnvoi] = useState(false)
  const [creation, setCreation] = useState(false)
  const restantes = placesRestantes(donnees)
  const trop = restantes !== null && choisis.length > restantes

  useEffect(() => {
    const inscrits = new Set(donnees.apprenants.map((a) => a.id))
    listerApprenants().then((liste) => setPersonnes(liste.filter((p) => !inscrits.has(p.id)))).catch(setErreurChargement)
  }, [donnees])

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

  // Après « Enregistrer » dans « Nouvel apprenant » : inscription du nouvel apprenant. Si elle échoue, il reste créé :
  // retour à la liste (où il apparaît désormais) avec un message.
  async function creerPuisInscrire(cree) {
    try {
      await onAjouter([cree.id])
    } catch (e) {
      setPersonnes((liste) => [...(liste || []), cree])
      setErreur(`L’apprenant « ${nomComplet(cree)} » a été créé, mais n’a pas pu être ajouté à la session : ${e.message}`)
      setCreation(false)
    }
  }

  // Maquette 06 : la fenêtre « Nouvel apprenant » de la SCRUM-112 (mêmes champs, règles et messages), présentée
  // « Créer un apprenant » ; « ‹ Retour à la liste » garde les cases cochées, « Annuler » et la croix ferment le panneau
  if (creation) {
    return (
      <PanneauApprenant titre="Créer un apprenant" simple onFermer={onFermer} onCree={creerPuisInscrire}
        sousTitre={`Il sera ajouté à la session « ${titreSession} » après enregistrement`}
        pied={(enregistrer, envoiCreation) => (
          <div className="app-pied-retour">
            <button type="button" className="app-btn app-btn-secondaire app-retour" onClick={() => setCreation(false)}>‹ Retour à la liste</button>
            <button type="button" className="app-btn app-btn-secondaire" onClick={onFermer}>Annuler</button>
            <button type="button" className="app-btn app-btn-principal" onClick={enregistrer} disabled={envoiCreation}>Enregistrer et ajouter</button>
          </div>
        )} />
    )
  }

  const affichees = personnes ? filtrerApprenants(personnes, recherche) : []
  const sousTitre = restantes === null ? titreSession
    : `${titreSession} · ${restantes} ${restantes > 1 ? 'places restantes' : 'place restante'}`
  let vide = null
  if (personnes?.length === 0) vide = 'Tous les apprenants du centre sont déjà inscrits à cette session.'
  else if (personnes && affichees.length === 0) vide = `Aucun apprenant ne correspond à « ${recherche.trim()} ».`
  return (
    <Modal onFermer={onFermer} classeFond="pa-fond">
      <dialog open className="pa oa-panneau" aria-modal="true" aria-labelledby="oa-ajout">
        <div className="pa-tete">
          <div>
            <h2 id="oa-ajout">Ajouter des apprenants</h2>
            <p className="sub">{sousTitre}</p>
          </div>
          <button type="button" className="pa-croix ns-croix" aria-label="Fermer" onClick={onFermer}><Icone nom="x" taille={18} /></button>
        </div>
        <div className="pa-corps">
          {personnes === null
            ? (erreurChargement ? <ErreurChargement erreur={erreurChargement} /> : <p className="chargement">Chargement des apprenants…</p>)
            : (
              <div className="ns-choix">
                <div className="ns-choix-haut">
                  <span className="ns-recherche">
                    <input type="search" className="inp" placeholder="Rechercher un apprenant ou une entreprise"
                      aria-label="Rechercher un apprenant ou une entreprise" value={recherche} autoComplete="off" autoFocus
                      onChange={(e) => setRecherche(e.target.value)} />
                    {recherche && (
                      <button type="button" className="ns-effacer" aria-label="Effacer la recherche" onClick={() => setRecherche('')}>
                        <Icone nom="x" taille={16} epaisseur={2.6} />
                      </button>
                    )}
                  </span>
                  <span className="ns-compteur">{choisis.length} {choisis.length > 1 ? 'sélectionnés' : 'sélectionné'}</span>
                </div>
                <ul className="ns-personnes" aria-label="Apprenants du centre">
                  {affichees.map((p) => (
                    <li key={p.id} className={choisis.includes(p.id) ? 'on' : ''}>
                      <label>
                        <span className={`ns-avatar oa-av oa-av${p.id % 6}`} aria-hidden="true">{initiales(p)}</span>
                        <span className="ns-nom"><b>{nomComplet(p)}</b><span>{detailApprenant(p)}</span></span>
                        <input type="checkbox" checked={choisis.includes(p.id)} onChange={() => basculer(p.id)} />
                      </label>
                    </li>
                  ))}
                  {vide && <li className="ns-vide">{vide}</li>}
                </ul>
              </div>
            )}
          {trop && <p className="errtxt ns-erreur" role="alert">{msgTrop(choisis.length, restantes)}</p>}
          {erreur && <p className="errtxt ns-erreur" role="alert">{erreur}</p>}
          <div className="oa-absent">
            <span>Un apprenant absent de la liste ?</span>
            <button type="button" className="btn btn-line oa-creer" onClick={() => { setErreur(null); setCreation(true) }}>
              + Créer un apprenant
            </button>
          </div>
        </div>
        <div className="pa-pied">
          <button type="button" className="btn btn-line" onClick={onFermer}>Annuler</button>
          <button type="button" className="btn btn-primary" disabled={envoi || trop || choisis.length === 0} onClick={ajouter}>
            {choisis.length ? `Ajouter (${choisis.length})` : 'Ajouter'}
          </button>
        </div>
      </dialog>
    </Modal>
  )
}

// SCRUM-179 (maquettes SCRUM-179_01 à 04), présentation de la maquette M1 : onglet Apprenants de la fiche session, posé
// sur le fond blanc. Liste des inscrits (« Inscrit via » : entreprise ou « Individuel »), retrait confirmé (jamais le
// dernier apprenant). M1 (décision produit) : plus d'ajout depuis l'onglet. Le panneau « Ajouter des apprenants » et ses
// appels sont gardés pour resservir ailleurs : `ajoutPossible` réaffiche le bouton (faux dans la fiche).
// `onModifie` : appelé après un ajout ou un retrait, pour mettre à jour l'en-tête et le nombre de l'onglet.
export function OngletApprenants({ sessionId, titreSession, onModifie, lectureSeule = false, ajoutPossible = false }) {
  const [donnees, setDonnees] = useState(null)
  const [succes, setSucces] = useState(null) // SCRUM-199 : { texte, note } après un ajout ou un retrait
  const [arrivees, setArrivees] = useState([]) // SCRUM-199 : fenêtres « Que doit recevoir … ? » à ouvrir, une à la fois
  const [messagesArrivee, setMessagesArrivee] = useState([])
  const [apercu, setApercu] = useState(null)
  const [envoiOuvert, setEnvoiOuvert] = useState(null)
  const [erreurChargement, setErreurChargement] = useState(null)
  const [message, setMessage] = useState(null)
  const [aRetirer, setARetirer] = useState(null)
  const [envoi, setEnvoi] = useState(false)
  const [panneau, setPanneau] = useState(false)

  useEffect(() => { apprenantsSession(sessionId).then(setDonnees).catch(setErreurChargement) }, [sessionId])

  function demanderRetrait(apprenant) {
    // CA5 : le dernier apprenant ne peut pas être retiré
    if (donnees.apprenants.length <= 1) { setMessage(MSG_DERNIER); return }
    setMessage(null)
    setSucces(null)
    setApercu(null)
    setARetirer(apprenant)
    apercuRetrait(sessionId, apprenant.id).then(setApercu).catch(() => {})
  }

  async function retirer() {
    setEnvoi(true)
    try {
      const reponse = await retirerApprenantSession(sessionId, aRetirer.id)
      setDonnees(reponse)
      setSucces({ texte: messageRetrait(aRetirer, reponse.retrait), note: noteHistorique(aRetirer, reponse.retrait) })
      onModifie()
    } catch (e) {
      setMessage(e.message)
    } finally {
      setEnvoi(false)
      setARetirer(null)
    }
  }

  async function ajouter(ids) {
    const reponse = await ajouterApprenantsSession(sessionId, ids)
    setDonnees(reponse)
    setPanneau(false)
    setMessage(null)
    setSucces(null)
    setMessagesArrivee([])
    setArrivees((reponse.arrivees || []).filter(fenetreUtile))
    onModifie()
  }

  // SCRUM-199 : fenêtre suivante ; à la dernière, les messages de confirmation de chaque apprenant
  function arriveeTerminee(texte) {
    const messages = texte ? [...messagesArrivee, texte] : messagesArrivee
    setMessagesArrivee(messages)
    setArrivees((liste) => liste.slice(1))
    if (arrivees.length === 1 && messages.length) setSucces({ texte: messages.join(' ') })
  }

  async function ouvrirEnvoi(id) {
    try {
      const { envois } = await envoisSession(sessionId)
      setEnvoiOuvert(envois.find((e) => e.id === id) || null)
    } catch (e) {
      setMessage(e.message)
    }
  }

  if (!donnees) {
    return (
      <div className="card fs-vide">
        {erreurChargement ? <ErreurChargement erreur={erreurChargement} /> : <p className="chargement">Chargement des apprenants…</p>}
      </div>
    )
  }
  return (
    <section className="ap-onglet" aria-labelledby="oa-titre">
      <div className="ap-tete">
        <div>
          <span className="fs-petit-titre">Apprenants</span>
          <h2 id="oa-titre" className="ap-titre">Apprenants · {resumePlaces(donnees)}</h2>
        </div>
        {ajoutPossible && !lectureSeule && (
          <button type="button" className="btn btn-primary oa-ajouter" onClick={() => { setMessage(null); setPanneau(true) }}>
            <Icone nom="plus" taille={16} epaisseur={2.4} />Ajouter des apprenants
          </button>
        )}
      </div>
      {succes && (
        <div className="sp-bandeau od-bandeau" role="status">
          <Icone nom="check" taille={18} epaisseur={2.4} /><span>{succes.texte}</span>
          <button type="button" className="sp-fermer" aria-label="Fermer le message" onClick={() => setSucces(null)}><Icone nom="x" taille={18} /></button>
        </div>
      )}
      {message && <p className="oa-message" role="alert">{message}</p>}
      <table className="ap-table">
        <thead>
          <tr><th scope="col">Apprenant</th><th scope="col">Inscrit via</th><th scope="col"><span className="ap-cache">Actions</span></th></tr>
        </thead>
        <tbody>
          {donnees.apprenants.map((a) => {
            const via = inscritVia(a)
            return (
              <tr key={a.id}>
                <td>
                  <div className="ap-qui">
                    <span className={`ap-initiales ap-deg${a.id % 6}`} aria-hidden="true">{initiales(a)}</span>
                    <span className="ap-textes"><b>{nomComplet(a)}</b><span>{a.email}</span></span>
                  </div>
                </td>
                <td className="ap-col-via">
                  {a.entreprise
                    ? (
                      <div className="ap-via">
                        <span className="ap-immeuble" aria-hidden="true"><Icone nom="batiment" taille={15} /></span>
                        <span className="ap-textes"><b>{via.titre}</b>{via.detail && <span>{via.detail}</span>}</span>
                      </div>
                    )
                    : <span className="ap-individuel"><Icone nom="personne" taille={13} epaisseur={2.4} />Individuel</span>}
                </td>
                <td className="ap-col-actions">
                  {!lectureSeule && <MenuLigne apprenant={a} onRetirer={demanderRetrait} classe="ap-points" corbeille />}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {succes?.note && <p className="ar-historique">{succes.note}</p>}
      {aRetirer && <ConfirmerRetrait apprenant={aRetirer} envoi={envoi} apercu={apercu} onAnnuler={() => setARetirer(null)} onOk={retirer} />}
      {arrivees.length > 0 && (
        <FenetreApprenantAjoute key={arrivees[0].apprenant.id} session={{ id: sessionId, formation_intitule: titreSession }}
                                arrivee={arrivees[0]} onTermine={arriveeTerminee} onOuvrirEnvoi={ouvrirEnvoi} />
      )}
      {envoiOuvert && (
        <FenetreDestinataires sessionId={sessionId} envoi={envoiOuvert} categorie={null} onFermer={() => setEnvoiOuvert(null)} />
      )}
      {panneau && <PanneauAjout titreSession={titreSession} donnees={donnees} onFermer={() => setPanneau(false)} onAjouter={ajouter} />}
    </section>
  )
}
