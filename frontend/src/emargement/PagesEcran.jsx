import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { EcranDemiJournee } from './EcranDemiJournee'
import { horaires, jourLisible, pastille } from './reglesEmargement'
import {
  cloturerDepuisCompte, cloturerParLien, departDepuisCompte, departParLien, ecranFormateur, envoyerLienDepuisCompte, envoyerLienParLien, feuilleFormateur,
  feuilleSession, lancerDepuisCompte, lancerParLien, qrDepuisCompte, qrParLien, suiviDepuisCompte, suiviParLien,
} from './serviceEmargement'
import { useSuiviDirect } from './useSuiviDirect'
import './emargement.css'

// SCRUM-269 : « Envoyer le lien » : la feuille renvoyée (avec son message) ou le refus du serveur
function useEnvoiLien(envoyer, setFeuille) {
  const [erreurLien, setErreurLien] = useState(null)
  const envoyerLien = async (apprenant) => {
    setErreurLien(null)
    try {
      setFeuille(await envoyer(apprenant))
    } catch (e) {
      setErreurLien(e.message)
    }
  }
  return { envoyerLien, erreurLien }
}

function Etat({ erreur, chargement }) {
  if (erreur) return <p className="mod-erreur em-bloc" role="alert">{erreur.message}</p>
  return <p className="chargement">{chargement}</p>
}

// SCRUM-265 : « Lancer » / « QR code » depuis l'onglet Émargement : l'écran formateur sur le poste du gestionnaire ;
// le formateur signe dans le cadre (décision BA du 04/12/2026)
export function PageEcranSession() {
  const { id, feuille: feuilleId } = useParams()
  const [feuille, setFeuille] = useState(null)
  const [erreur, setErreur] = useState(null)
  useEffect(() => { feuilleSession(id, feuilleId).then(setFeuille).catch(setErreur) }, [id, feuilleId])
  const chargerQr = useCallback(() => qrDepuisCompte(id, feuilleId), [id, feuilleId])
  const lien = useEnvoiLien((a) => envoyerLienDepuisCompte(id, feuilleId, a), setFeuille)
  // SCRUM-270 : suivi en direct (RG-E29) et départ anticipé (RG-E17)
  const chargerSuivi = useCallback(() => suiviDepuisCompte(id, feuilleId), [id, feuilleId])
  useSuiviDirect(chargerSuivi, feuille?.statut === 'EN_COURS', setFeuille)
  const depart = async (a, heure) => setFeuille(await departDepuisCompte(id, feuilleId, a, heure))
  const cloturer = async (confirme) => setFeuille(await cloturerDepuisCompte(id, feuilleId, confirme)) // SCRUM-271
  const retour = <Link className="fs-retour" to={`/sessions/${id}`} state={{ onglet: 'emargement' }}>‹ Émargement de la session</Link>
  if (!feuille) return <div className="wrap">{retour}<Etat erreur={erreur} chargement="Chargement de l’écran formateur…" /></div>
  return (
    <div className="wrap">
      <EcranDemiJournee feuille={feuille} retour={retour} chargerQr={chargerQr} {...lien} depart={depart} cloturer={cloturer}
        onLancer={async (signature) => setFeuille(await lancerDepuisCompte(id, feuilleId, signature))} />
    </div>
  )
}

// SCRUM-264 (RG-E04) : page du lien personnel du formateur, sans compte : ses demi-journées de la session
export function PageLienFormateur() {
  const { lien } = useParams()
  const [ecran, setEcran] = useState(null)
  const [erreur, setErreur] = useState(null)
  useEffect(() => { ecranFormateur(lien).then(setEcran).catch(setErreur) }, [lien])
  return (
    <main className="em-public">
      {!ecran && <Etat erreur={erreur} chargement="Chargement…" />}
      {ecran && (
        <>
          <header className="em-ecran-tete">
            <h1>Émargement · {ecran.formation}</h1>
            <p className="em-aide">{ecran.formateur} · ouvrez chaque demi-journée en signant, puis affichez le QR code.</p>
          </header>
          <ul className="em-liste-formateur">
            {ecran.feuilles.map((f) => {
              const { texte, classe } = pastille(f)
              return (
                <li key={f.id} className={f.date === ecran.aujourd_hui ? 'em-du-jour' : ''}>
                  <span><b>{jourLisible(f.date)} · {f.periode_libelle}</b> <span className="em-aide">{horaires(f)}</span></span>
                  <span className={`pill ${classe}`}>{texte}</span>
                  {['A_LANCER', 'EN_COURS'].includes(f.statut) && (
                    <Link className="btn btn-primary btn-sm" to={`/emargement/formateur/${encodeURIComponent(lien)}/${f.id}`}>
                      {f.statut === 'EN_COURS' ? 'QR code' : 'Ouvrir l’écran'}
                    </Link>
                  )}
                </li>
              )
            })}
          </ul>
          {ecran.feuilles.length === 0 && <p className="em-aide">Aucune demi-journée à votre nom pour cette session.</p>}
        </>
      )}
    </main>
  )
}

// SCRUM-264, SCRUM-265 : écran d'une demi-journée par le lien du formateur
export function PageFeuilleFormateur() {
  const { lien, feuille: feuilleId } = useParams()
  const [feuille, setFeuille] = useState(null)
  const [erreur, setErreur] = useState(null)
  useEffect(() => { feuilleFormateur(lien, feuilleId).then(setFeuille).catch(setErreur) }, [lien, feuilleId])
  const chargerQr = useCallback(() => qrParLien(lien, feuilleId), [lien, feuilleId])
  const envoi = useEnvoiLien((a) => envoyerLienParLien(lien, feuilleId, a), setFeuille)
  const chargerSuivi = useCallback(() => suiviParLien(lien, feuilleId), [lien, feuilleId])
  useSuiviDirect(chargerSuivi, feuille?.statut === 'EN_COURS', setFeuille)
  const depart = async (a, heure) => setFeuille(await departParLien(lien, feuilleId, a, heure))
  const cloturer = async (confirme) => setFeuille(await cloturerParLien(lien, feuilleId, confirme))
  const retour = <Link className="fs-retour" to={`/emargement/formateur/${encodeURIComponent(lien)}`}>‹ Mes demi-journées</Link>
  return (
    <main className="em-public">
      {!feuille && <>{retour}<Etat erreur={erreur} chargement="Chargement de l’écran formateur…" /></>}
      {feuille && (
        <EcranDemiJournee feuille={feuille} retour={retour} chargerQr={chargerQr} {...envoi} depart={depart} cloturer={cloturer}
          onLancer={async (signature) => setFeuille(await lancerParLien(lien, feuilleId, signature))} />
      )}
    </main>
  )
}
