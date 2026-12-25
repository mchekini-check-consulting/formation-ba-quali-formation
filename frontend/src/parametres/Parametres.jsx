import { useEffect, useState } from 'react'
import { Link, Navigate, useParams } from 'react-router-dom'
import './carteYousign.css'
import './parametres.css'
import { compteConnecte } from '../compte/serviceCompte'
import { EnTetePage } from '../components/EnTetePage'
import Icone from '../components/Icone'
import { adresseRubrique, correspond, GROUPES, RUBRIQUES, texteACompleter } from './rubriques'
import { lireEtatFacturation } from './serviceFacturation'
import { etatTuile, lireEtat } from './serviceOrganisme'
import { lireConnexionYousign } from './serviceYousign'

// État en bas d'une tuile (SCRUM-303) : à compléter (orange), complet ou connecté (vert), « Bientôt » (violet),
// sinon « Modifier → » (gris)
export function EtatTuile({ etat }) {
  if (etat?.type === 'a-completer') return <span className="par-etat par-etat-alerte">● {texteACompleter(etat)}</span>
  if (etat?.type === 'ok') return <span className="par-etat par-etat-ok">✓ {etat.texte}</span>
  if (etat?.type === 'bientot') return <span className="nav-badge par-etat">Bientôt</span>
  return <span className="par-etat">Modifier →</span>
}

// Rubrique pas encore développée : la carte « Bientôt disponible »
function CarteBientot({ icone }) {
  return (
    <div className="card bientot par-bientot">
      <span className="bientot-ic" aria-hidden="true"><Icone nom={icone} taille={26} /></span>
      <h3>Bientôt disponible</h3>
      <p className="sub">Cette rubrique est en cours de préparation. Elle sera disponible dans une prochaine version.</p>
    </div>
  )
}

// États connus : la connexion à Yousign, la facturation complète (SCRUM-299 : IBAN, BIC et RCS) et « Mon profil » (Bientôt)
// SCRUM-304 : section du serveur de chaque rubrique de l'organisme
const SECTIONS = { identite: 'identite', contacts: 'contacts', 'conditions-de-vente': 'conditions_vente' }

function useEtats() {
  const [connecte, setConnecte] = useState(null) // null : connexion pas encore lue
  const [facturation, setFacturation] = useState(null) // null : état pas encore lu
  const [manquants, setManquants] = useState(null) // SCRUM-304 : informations à compléter par rubrique
  useEffect(() => {
    let actif = true
    lireConnexionYousign()
      .then((c) => { if (actif) setConnecte(Boolean(c?.connecte)) })
      .catch(() => { if (actif) setConnecte(false) })
    lireEtatFacturation()
      .then((e) => { if (actif) setFacturation(Boolean(e?.complet)) })
      .catch(() => { /* état inconnu : « Modifier → » */ })
    lireEtat()
      .then((e) => { if (actif) setManquants(e?.manquants || null) })
      .catch(() => { /* état inconnu (ou compte non gestionnaire) : « Modifier → » */ })
    return () => { actif = false }
  }, [])
  return (rubrique) => {
    if (rubrique.bientot) return { type: 'bientot' }
    if (rubrique.id === 'signature-electronique' && connecte !== null) {
      return connecte ? { type: 'ok', texte: 'Connecté' } : { type: 'a-completer', texte: 'Non connecté' }
    }
    const section = SECTIONS[rubrique.id]
    if (section && manquants) return etatTuile(manquants[section])
    if (rubrique.id === 'facturation' && facturation !== null) {
      return facturation ? { type: 'ok', texte: 'Complet' } : { type: 'a-completer', texte: 'IBAN, BIC ou RCS à compléter' }
    }
    return null
  }
}

// Accueil : recherche et tuiles rangées par groupe ; la recherche filtre pendant la frappe, les groupes vides sont cachés
function Accueil({ rubriques }) {
  const [recherche, setRecherche] = useState('')
  const etatDe = useEtats()
  const trouvees = rubriques.filter((r) => correspond(r, recherche))
  return (
    <>
      <input type="search" className="par-recherche" value={recherche} onChange={(e) => setRecherche(e.target.value)}
             placeholder="Rechercher un réglage (ex. IBAN, retard, logo)…" aria-label="Rechercher un réglage" />
      {trouvees.length === 0 && <p className="par-hint par-aucun" role="status">Aucun réglage ne correspond à « {recherche.trim()} ».</p>}
      {GROUPES.map((groupe) => {
        const tuiles = trouvees.filter((r) => r.groupe === groupe)
        if (tuiles.length === 0) return null
        const titre = `par-groupe-${sansEspaces(groupe)}`
        return (
          <section key={groupe} className="par-groupe" aria-labelledby={titre}>
            <h2 id={titre} className="par-groupe-titre">{groupe}</h2>
            <ul className="par-tuiles">
              {tuiles.map((r) => (
                <li key={r.id}>
                  <Link className="par-tuile" to={adresseRubrique(r.id)}>
                    <span className="par-tuile-ic" aria-hidden="true"><Icone nom={r.icone} taille={20} /></span>
                    <b className="par-tuile-titre">{r.libelle}</b>
                    <span className="par-tuile-desc">{r.description}</span>
                    <EtatTuile etat={etatDe(r)} />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )
      })}
    </>
  )
}

const sansEspaces = (texte) => texte.toLowerCase().replace(/\s+/g, '-')

// Page d'une rubrique : fil d'Ariane, titre, phrase d'explication, puis le contenu
function Rubrique({ rubrique }) {
  const Contenu = rubrique.composant
  return (
    <>
      <nav className="par-ariane" aria-label="Fil d’Ariane">
        <Link to="/parametres">← Paramètres</Link>
        <span aria-hidden="true">›</span>
        <span aria-current="page">{rubrique.libelle}</span>
      </nav>
      <section className="par-rubrique" aria-labelledby="par-rubrique-titre">
        <div className="par-rubrique-tete">
          <h2 id="par-rubrique-titre">{rubrique.libelle}</h2>
          <p className="par-hint">{rubrique.phrase}</p>
        </div>
        {Contenu ? <Contenu /> : <CarteBientot icone={rubrique.icone} />}
      </section>
    </>
  )
}

// Page Paramètres (menu de gauche et menu du profil, SCRUM-303) : accueil en tuiles sur /parametres, une adresse par
// rubrique ; une rubrique inconnue revient à l'accueil. « E-mails » (SCRUM-206) et « Facturation » (SCRUM-299) sont
// réservées au gestionnaire.
function Parametres() {
  const { rubrique: id } = useParams()
  const [gestionnaire, setGestionnaire] = useState(null) // null : compte pas encore lu

  useEffect(() => {
    let actif = true
    compteConnecte().then((compte) => { if (actif) setGestionnaire(compte?.role === 'GESTIONNAIRE') })
    return () => { actif = false }
  }, [])

  const rubrique = id && RUBRIQUES.find((r) => r.id === id)
  if (id && (!rubrique || (rubrique.gestionnaire && gestionnaire === false))) return <Navigate to="/parametres" replace />

  return (
    <div className="wrap">
      <EnTetePage titre="Paramètres" />
      {rubrique ? <Rubrique rubrique={rubrique} /> : (
        <>
          <p className="sub page-sous-titre">Les réglages de votre centre de formation.</p>
          <Accueil rubriques={RUBRIQUES.filter((r) => !r.gestionnaire || gestionnaire)} />
        </>
      )}
    </div>
  )
}

export default Parametres
