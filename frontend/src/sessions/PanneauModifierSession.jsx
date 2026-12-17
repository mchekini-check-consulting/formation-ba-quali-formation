import { useEffect, useState } from 'react'
import ErreurChargement from '../components/ErreurChargement'
import Icone from '../components/Icone'
import Modal from '../components/Modal'
import { EtapeInformations, Etapes, ListePersonnes } from '../pages/NouvelleSession'
import { MSG_APPRENANT, MSG_FORMATEUR, msgTropApprenants } from './regles'
import { refusModification, verifierModification } from './regleModification'
import {
  apprenantsSession, formateursSession, listerApprenants, listerFormateurs, listerFormations, modifierSession, valeursSession,
} from './serviceApi'

// SCRUM-36 (pas de maquette : style des panneaux des SCRUM-179 et 180) : panneau latéral « Modifier la session » de la
// fiche, pré-rempli avec les valeurs actuelles, mêmes règles et messages que la création ; en plus, pas moins de places
// que d'inscrits. SCRUM-294 : les 3 étapes de la création (Informations, Formateurs, Apprenants) ; formateurs et
// apprenants actuels cochés, d'autres à cocher parmi les fiches existantes (la création d'une fiche reste dans Parties
// prenantes) ; au moins un formateur, au moins un apprenant, pas plus d'apprenants que de places. « Enregistrer » à
// chaque étape : tout est enregistré en une fois ; un apprenant ajouté ou retiré suit les règles de la SCRUM-199.
// « Annuler » ferme sans rien enregistrer ; « Enregistrer » renvoie la fiche à jour, avec `arrivees` (onEnregistre).
export function PanneauModifierSession({ session, onFermer, onEnregistre }) {
  const [donnees, setDonnees] = useState(null) // { formations, formateurs, apprenants } (listes du centre)
  const [s, setS] = useState(null)
  const [formateurs, setFormateurs] = useState([])
  const [apprenants, setApprenants] = useState([])
  const [etape, setEtape] = useState(1)
  const [erreurChargement, setErreurChargement] = useState(null)
  const [erreurs, setErreurs] = useState({})
  const [erreur, setErreur] = useState(null)
  const [envoi, setEnvoi] = useState(false)

  useEffect(() => {
    Promise.all([listerFormations(), valeursSession(session.id), listerFormateurs(), listerApprenants(),
      formateursSession(session.id), apprenantsSession(session.id)])
      .then(([f, valeurs, fo, a, affectes, inscrits]) => {
        setDonnees({ formations: f, formateurs: fo, apprenants: a })
        setFormateurs(affectes.formateurs.map((x) => x.id))
        setApprenants(inscrits.apprenants.map((x) => x.id))
        setS(valeurs)
      })
      .catch(setErreurChargement)
  }, [session.id])

  // Mêmes comportements que la création : l'erreur d'un champ modifié disparaît
  const changer = (modif) => {
    setS({ ...s, ...modif })
    setErreurs(Object.fromEntries(Object.entries(erreurs).filter(([k]) => !(k in modif))))
  }
  const saisie = (k) => ({
    id: `ns-${k}`, value: s[k], autoComplete: 'off', onChange: (e) => changer({ [k]: e.target.value }),
    className: `inp${erreurs[k] ? ' err' : ''}`, 'aria-invalid': erreurs[k] ? true : undefined,
    'aria-describedby': erreurs[k] ? `ns-${k}-err` : undefined,
  })
  const basculer = (liste, setListe) => (id) => { setErreur(null); setListe(liste.includes(id) ? liste.filter((x) => x !== id) : [...liste, id]) }
  const allerA = (n) => { setErreur(null); setEtape(n) }
  const places = Number(s?.places)
  const depasse = apprenants.length > places

  // Contrôles des 3 étapes : la première en défaut s'affiche avec son message
  const controler = () => {
    const e = verifierModification(s, apprenants.length)
    setErreurs(e)
    if (Object.keys(e).length) { setEtape(1); return false }
    if (formateurs.length === 0) { setEtape(2); setErreur(MSG_FORMATEUR); return false }
    if (apprenants.length === 0) { setEtape(3); setErreur(MSG_APPRENANT); return false }
    if (depasse) { setEtape(3); return false }
    return true
  }

  const enregistrer = async () => {
    setErreur(null)
    if (!controler() || envoi) return
    setEnvoi(true)
    try {
      onEnregistre(await modifierSession(session.id, s, { formateurs, apprenants }))
    } catch (err) {
      const refus = refusModification(err)
      setEnvoi(false)
      setEtape(refus.etape || 1)
      if (refus.champs) setErreurs(refus.champs)
      else setErreur(refus.message)
    }
  }

  let corps
  if (!s) {
    corps = erreurChargement ? <ErreurChargement erreur={erreurChargement} /> : <p className="chargement">Chargement de la session…</p>
  } else {
    corps = (
      <>
        <Etapes etape={etape} />
        {etape === 1 && <EtapeInformations s={s} erreurs={erreurs} saisie={saisie} formations={donnees.formations} changer={changer} avecFse />}
        {etape === 2 && (
          <>
            <h3>Formateur(s) <span className="req">*</span></h3>
            <ListePersonnes titre="Formateurs" placeholder="Rechercher un formateur" personnes={donnees.formateurs} choisis={formateurs}
              onBasculer={basculer(formateurs, setFormateurs)} detail={(p) => p.email} />
          </>
        )}
        {etape === 3 && (
          <>
            <h3>Apprenant(s) <span className="req">*</span> <span className={`ns-places${depasse ? ' depasse' : ''}`}>· {apprenants.length} / {places} places</span></h3>
            <ListePersonnes titre="Apprenants" placeholder="Rechercher un apprenant ou une entreprise" personnes={donnees.apprenants} choisis={apprenants}
              onBasculer={basculer(apprenants, setApprenants)} detail={(p) => `${p.entreprise || 'Individuel'} · ${p.email}`} />
          </>
        )}
        {etape > 1 && <p className="ns-info">Un apprenant ou un formateur absent de la liste ? Déclarez-le dans « Parties prenantes ».</p>}
      </>
    )
  }
  const message = erreur || (s && etape === 3 && depasse ? msgTropApprenants(apprenants.length, places) : null)
  return (
    <Modal onFermer={onFermer} classeFond="pa-fond">
      <dialog open className="pa oa-panneau ms-panneau" aria-modal="true" aria-labelledby="ms-titre">
        <div className="pa-tete">
          <div>
            <h2 id="ms-titre">Modifier la session</h2>
            <p className="sub">Les champs marqués d’un astérisque sont obligatoires.</p>
          </div>
          <button type="button" className="pa-croix ns-croix" aria-label="Fermer" onClick={onFermer}><Icone nom="x" taille={18} /></button>
        </div>
        <div className="pa-corps">
          {corps}
          {message && <p className="errtxt ns-erreur" role="alert">{message}</p>}
        </div>
        <div className="pa-pied">
          {etape === 1
            ? <button type="button" className="btn btn-line" onClick={onFermer}>Annuler</button>
            : <button type="button" className="btn btn-line" onClick={() => allerA(etape - 1)}>Précédent</button>}
          {s && etape < 3 && <button type="button" className="btn btn-line" onClick={() => allerA(etape + 1)}>Suivant</button>}
          <button type="button" className="btn btn-primary" onClick={enregistrer} disabled={!s || envoi}>Enregistrer</button>
        </div>
      </dialog>
    </Modal>
  )
}
