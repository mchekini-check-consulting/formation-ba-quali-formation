import { useEffect, useState } from 'react'
import SuggestionEmail from '../components/SuggestionEmail'
import { verifierEmail } from '../components/verificationEmail'
import { listerEntreprisesCentre } from './serviceEmargement'

// SCRUM-266 « Modifier la feuille d'émargement » : menus et panneaux de la feuille ouverte par le gestionnaire
// (maquette : prototype-sessions, prevModal). Les contrôles sont faits par le serveur ; ici, seulement l'affichage.

const RECHERCHE_MIN = 2
const initiales = (nom) => nom.split(' ').map((m) => m[0]).join('').slice(0, 2).toUpperCase()
// « Créer « Julie Martin » » : seulement pour un prénom et un nom, et si personne ne porte exactement ce nom
const peutCreer = (q, trouves) => q.trim().includes(' ')
  && !trouves.some((t) => t.nom.toLowerCase() === q.trim().replace(/\s+/g, ' ').toLowerCase())

// Menu ⋯ d'une ligne (apprenant ou formateur) : un seul choix
export function MenuLigne({ libelle, choix, onChoisir }) {
  const [ouvert, setOuvert] = useState(false)
  return (
    <span className="em-menu">
      <button type="button" className="em-points" aria-haspopup="menu" aria-expanded={ouvert} aria-label={libelle}
        onClick={() => setOuvert(!ouvert)}>⋯</button>
      {ouvert && (
        <span className="em-menu-liste" role="menu">
          <button type="button" role="menuitem" onClick={() => { setOuvert(false); onChoisir() }}>{choix}</button>
        </span>
      )}
    </span>
  )
}

// RG-E44 : « Retirer … de cette feuille ? » sur la ligne de l'apprenant
export function ConfirmerRetrait({ nom, onAnnuler, onRetirer }) {
  return (
    <div className="em-confirmer" role="alertdialog" aria-label={`Retirer ${nom} de cette feuille ?`}>
      <span>Retirer <b>{nom}</b> de cette feuille ?</span>
      <button type="button" className="btn btn-line btn-sm" onClick={onAnnuler}>Annuler</button>
      <button type="button" className="btn btn-danger btn-sm" onClick={onRetirer}>Retirer</button>
    </div>
  )
}

// Recherche avec suggestions (2 lettres au moins), commune aux apprenants et aux formateurs
function useRecherche(chercher) {
  const [q, setQ] = useState('')
  const [trouves, setTrouves] = useState([])
  useEffect(() => {
    if (q.trim().length < RECHERCHE_MIN) return undefined
    let actif = true
    const minuteur = setTimeout(() => {
      chercher(q.trim()).then((r) => { if (actif) setTrouves(r) }).catch(() => { if (actif) setTrouves([]) })
    }, 200)
    return () => { actif = false; clearTimeout(minuteur) }
  }, [q, chercher])
  return { q, setQ, trouves: q.trim().length < RECHERCHE_MIN ? [] : trouves }
}

// E-mail obligatoire, avec la suggestion de SCRUM-208 en quittant le champ
function ChampEmail({ id, valeur, onChange, placeholder }) {
  const [suggestion, setSuggestion] = useState(null)
  const verifier = () => verifierEmail(valeur).then((r) => setSuggestion(r.suggestion)).catch(() => setSuggestion(null))
  return (
    <span className="em-champ-email">
      <input id={id} type="email" value={valeur} placeholder={placeholder} aria-label="E-mail"
        onChange={(e) => onChange(e.target.value)} onBlur={verifier} />
      <SuggestionEmail suggestion={suggestion} onChoisir={() => { onChange(suggestion); setSuggestion(null) }} />
    </span>
  )
}

// Nouvelle personne : e-mail (+ entreprise ou « Particulier » pour un apprenant)
function NouvellePersonne({ nom, apprenant, onCreer, onRetour, erreur }) {
  const [email, setEmail] = useState('')
  const [entreprise, setEntreprise] = useState('')
  const [entreprises, setEntreprises] = useState([])
  useEffect(() => {
    if (!apprenant) return undefined
    let actif = true
    listerEntreprisesCentre().then((l) => { if (actif) setEntreprises(l) }).catch(() => {})
    return () => { actif = false }
  }, [apprenant])
  const texte = apprenant ? 'Nouvelle personne' : 'Nouveau formateur'
  const suite = apprenant ? 'Elle sera inscrite à la session et ajoutée à la feuille.' : 'Il recevra son lien pour lancer l’émargement.'
  return (
    <div className="em-nouveau">
      <p className="em-aide">{texte} : <b>{nom}</b>. {suite}</p>
      <div className="em-nouveau-champs">
        <ChampEmail id="em-nouveau-email" valeur={email} onChange={setEmail}
          placeholder={apprenant ? 'E-mail (obligatoire, pour signer)' : 'E-mail (obligatoire, pour recevoir son lien)'} />
        {apprenant && (
          <select aria-label="Entreprise ou statut" value={entreprise} onChange={(e) => setEntreprise(e.target.value)}>
            <option value="">Particulier</option>
            {entreprises.map((e) => <option key={e.id} value={e.id}>{e.raison_sociale}</option>)}
          </select>
        )}
      </div>
      {erreur && <p className="mod-erreur" role="alert">{erreur}</p>}
      <div className="em-nouveau-actions">
        <button type="button" className="btn btn-primary btn-sm"
          onClick={() => onCreer({ nom_complet: nom, email, ...(apprenant ? { entreprise: entreprise || null } : {}) })}>
          {apprenant ? 'Inscrire et ajouter à la feuille' : 'Créer et le mettre sur la feuille'}
        </button>
        <button type="button" className="btn btn-line btn-sm" onClick={onRetour}>Retour</button>
      </div>
    </div>
  )
}

// Panneau de recherche : « + Ajouter un apprenant » (RG-E45) ou « Changer de formateur » (RG-E48)
export function PanneauRecherche({ titre, placeholder, apprenant, chercher, onChoisir, onCreer, onFermer }) {
  const { q, setQ, trouves } = useRecherche(chercher)
  const [nouveau, setNouveau] = useState(false)
  const [erreur, setErreur] = useState(null)
  const choisir = async (envoi) => {
    setErreur(null)
    try { await envoi() } catch (e) { setErreur(e.message) }
  }
  const aucun = apprenant ? 'Aucun apprenant trouvé.' : 'Aucun formateur trouvé.'
  return (
    <div className="em-panneau">
      <div className="em-panneau-tete">
        <label htmlFor="em-recherche">{titre}</label>
        <button type="button" className="em-points" aria-label="Fermer" onClick={onFermer}>✕</button>
      </div>
      <input id="em-recherche" autoComplete="off" placeholder={placeholder} value={q}
        onChange={(e) => { setQ(e.target.value); setNouveau(false) }} />
      {nouveau
        ? <NouvellePersonne nom={q.trim().replace(/\s+/g, ' ')} apprenant={apprenant} erreur={erreur}
            onCreer={(corps) => choisir(() => onCreer(corps))} onRetour={() => { setNouveau(false); setErreur(null) }} />
        : (
          <div className="em-suggestions">
            {q.trim().length < RECHERCHE_MIN && <p className="em-aide">Tapez au moins 2 lettres du nom ou du prénom.</p>}
            {q.trim().length >= RECHERCHE_MIN && trouves.length === 0 && <p className="em-aide">{aucun}</p>}
            <ul className="em-suggestions-liste" aria-label="Suggestions">
              {trouves.map((t) => (
                <li key={t.id}>
                  <button type="button" className="em-suggestion" onClick={() => choisir(() => onChoisir(t.id))}>
                    <span className="em-initiales" aria-hidden="true">{initiales(t.nom)}</span>
                    <span><b>{t.nom}</b><span className="em-aide"> {sousTitre(t, apprenant)}</span></span>
                  </button>
                </li>
              ))}
              {q.trim().length >= RECHERCHE_MIN && peutCreer(q, trouves) && (
                <li>
                  <button type="button" className="em-suggestion em-creer" onClick={() => setNouveau(true)}>
                    <span className="em-initiales" aria-hidden="true">+</span>
                    <span><b>Créer « {q.trim().replace(/\s+/g, ' ')} »</b>
                      <span className="em-aide"> {apprenant ? 'Nouvelle personne, inscrite à la session' : 'Nouveau formateur'}</span></span>
                  </button>
                </li>
              )}
            </ul>
            {erreur && <p className="mod-erreur" role="alert">{erreur}</p>}
          </div>
        )}
    </div>
  )
}

function sousTitre(t, apprenant) {
  if (apprenant) return `${t.detail} · ${t.inscrit ? 'inscrit à la session' : 'sera inscrit à la session'}`
  return [t.detail, t.de_la_session ? 'formateur de la session' : ''].filter(Boolean).join(' · ')
}

// RG-E44, RG-E45, RG-E48 : qui a fait quoi, et quand (en bas de la feuille du gestionnaire)
export function Modifications({ modifications }) {
  if (!modifications?.length) return null
  const quand = (iso) => new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }).replace(' ', ' à ')
  return (
    <section className="em-modifications" aria-labelledby="em-modifications-titre">
      <h3 id="em-modifications-titre">Modifications</h3>
      <ul>
        {modifications.map((m, i) => <li key={i}>{m.texte} · <span className="em-aide">{m.par} · {quand(m.le)}</span></li>)}
      </ul>
    </section>
  )
}
