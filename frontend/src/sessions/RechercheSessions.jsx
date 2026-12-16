import { useEffect, useState } from 'react'
import Icone from '../components/Icone'
import { MODALITES_SESSION } from './regles'
import { ChoixPeriode } from './ChoixPeriode'
import { CRITERES_VIDES, filtreActif, nombreFiltres } from './regleRecherche'
import { listerFormateurs, listerFormations } from './serviceApi'
import '../apprenants/apprenants.css'

// SCRUM-196 (pas de maquette : style de la liste des sessions et des champs de recherche de Parties prenantes) : barre
// d'outils de la page Sessions, entre les onglets et le tableau. À gauche la recherche ; à droite « Effacer les filtres »
// (si un critère est actif) et « Filtrer », qui affiche les listes Formation (formations du centre), Formateur
// (formateurs du centre), Modalité et Période (calendrier) (demandes de la BA : page plus légère, filtre par date). Les critères vivent dans la page : ils sont perdus quand on la quitte.
// La barre reste sous la fenêtre « Nouvelle session » (SCRUM-166), ouverte par-dessus la page : ses listes portent des
// noms distincts (« Filtrer par … ») et leurs choix sont des attributs `label`, pour ne pas se confondre avec les champs
// du formulaire.

export function EffacerFiltres({ onEffacer }) {
  return <button type="button" className="btn btn-line sr-effacer" onClick={onEffacer}>Effacer les filtres</button>
}

// `avant` (maquette E3) : les onglets de la page, sur la même ligne, à gauche ; un espace les sépare de la recherche.
// `apres` : le bouton principal de la page (« + Nouvelle session »), tout à droite de la ligne, après « Filtrer ».
export function BarreRechercheSessions({ criteres, onChanger, avant = null, apres = null }) {
  const [formations, setFormations] = useState([])
  const [formateurs, setFormateurs] = useState([])
  useEffect(() => {
    // Listes indisponibles : seul « Toutes » / « Tous » est proposé, la page reste utilisable
    const liste = (setListe) => (l) => setListe(Array.isArray(l) ? l : [])
    listerFormations().then(liste(setFormations)).catch(() => {})
    listerFormateurs().then(liste(setFormateurs)).catch(() => {})
  }, [])
  const changer = (cle) => (e) => onChanger({ ...criteres, [cle]: e.target.value })
  // Bouton « Filtrer » : affiche ou masque les trois listes (page plus légère) ; son nombre = filtres appliqués
  const [ouvert, setOuvert] = useState(false)
  const appliques = nombreFiltres(criteres)
  return (
    <div className="app-page sr-zone">
      <div className="sr-barre">
        {avant}
        <span className="sr-espace" />
        <span className="sr-recherche">
          <Icone nom="search" taille={16} />
          <input type="search" className="app-inp app-recherche" aria-label="Rechercher une session" placeholder="Rechercher une session"
                 value={criteres.recherche} autoComplete="off" onChange={changer('recherche')} />
        </span>
        <div className="sr-actions">
          {filtreActif(criteres) && <EffacerFiltres onEffacer={() => onChanger(CRITERES_VIDES)} />}
          <button type="button" className={`btn btn-line sr-filtrer${ouvert ? ' ouvert' : ''}`} aria-expanded={ouvert}
                  aria-controls="sr-filtres" onClick={() => setOuvert(!ouvert)}>
            <Icone nom="filtre" taille={16} />Filtrer
            {appliques > 0 && <span className="sr-nombre" aria-label={`${appliques} filtre${appliques > 1 ? 's' : ''} appliqué${appliques > 1 ? 's' : ''}`}>{appliques}</span>}
          </button>
          {apres}
        </div>
      </div>
      <div className="sr-filtres" id="sr-filtres" hidden={!ouvert}>
        <span className="sr-filtre"><span aria-hidden="true">Formation</span>
          <select className="app-inp" aria-label="Filtrer par formation" value={criteres.formation} onChange={changer('formation')}>
            <option value="" label="Toutes" />
            {formations.map((f) => <option key={f.id} value={f.id} label={f.intitule} />)}
          </select></span>
        <span className="sr-filtre"><span aria-hidden="true">Formateur</span>
          <select className="app-inp" aria-label="Filtrer par formateur" value={criteres.formateur} onChange={changer('formateur')}>
            <option value="" label="Tous" />
            {formateurs.map((f) => <option key={f.id} value={f.id} label={`${f.prenom} ${f.nom}`} />)}
          </select></span>
        <span className="sr-filtre"><span aria-hidden="true">Modalité</span>
          <select className="app-inp" aria-label="Filtrer par modalité" value={criteres.modalite} onChange={changer('modalite')}>
            <option value="" label="Toutes" />
            {MODALITES_SESSION.map(([valeur, libelle]) => <option key={valeur} value={valeur} label={libelle} />)}
          </select></span>
        {/* Période : bouton et calendrier (sessions qui ont au moins un jour dans la période) */}
        <ChoixPeriode du={criteres.du} au={criteres.au} onChoisir={(periode) => onChanger({ ...criteres, ...periode })} />
      </div>
    </div>
  )
}
