import { useEffect, useId, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { LigneAction } from './BlocActions'
import { Pictogramme } from './Pictogramme'
import { lireQualiopi } from './serviceTableauDeBord'

// SCRUM-283 : bloc « Conformité Qualiopi » du tableau de bord, calculé par le serveur à l'ouverture de la page (sans
// période, RG29) à partir des preuves réelles du logiciel : cercle du taux, indicateurs validés et à compléter (sur 32),
// étiquette (RG34, « À renforcer » en orange), puis la ligne « Formations incomplètes » (RG35 : masquée à 0 ;
// « Compléter » ouvre la liste des formations filtrée sur « Incomplètes »). Attente discrète, message simple en cas d'erreur.

// Filtre de la liste des formations (FormationsListe) pour les formations « Incomplète selon Qualiopi »
export const FILTRE_INCOMPLETES = 'incomplete'
const A_RENFORCER = 'À renforcer'

// Cercle du taux (80 px : le tableau de bord tient sur un écran)
function Anneau({ pourcentage }) {
  const id = `tdb-anneau-${useId().replace(/:/g, '')}`
  const taille = 80
  const trait = 7
  const rayon = (taille - trait) / 2
  const tour = 2 * Math.PI * rayon
  return (
    <div className="tdb-anneau">
      <svg width={taille} height={taille} viewBox={`0 0 ${taille} ${taille}`} aria-hidden="true" focusable="false">
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#5B9BAE" />
            <stop offset="1" stopColor="#0E4A5C" />
          </linearGradient>
        </defs>
        <circle cx={taille / 2} cy={taille / 2} r={rayon} fill="none" stroke="#E3EEF2" strokeWidth={trait} />
        {/* À 0 % : pas de trait (sinon son bout arrondi dessine un point en haut du cercle) */}
        {pourcentage > 0 && (
          <circle cx={taille / 2} cy={taille / 2} r={rayon} fill="none" stroke={`url(#${id})`} strokeWidth={trait} strokeLinecap="round"
            strokeDasharray={`${(tour * pourcentage) / 100} ${tour}`} transform={`rotate(-90 ${taille / 2} ${taille / 2})`} />
        )}
      </svg>
      <div className="tdb-anneau-texte"><b>{pourcentage} %</b><span>conforme</span></div>
    </div>
  )
}

// Milieu du bloc : cercle et chiffres, ou attente, ou erreur
function Milieu({ etat, donnees }) {
  if (etat === 'chargement') return <p className="tdb-qualiopi-etat">Calcul de la conformité…</p>
  if (etat === 'erreur') return <p className="tdb-qualiopi-etat erreur" role="alert">Conformité indisponible pour le moment</p>
  return (
    <div className="tdb-qualiopi-milieu">
      <Anneau pourcentage={donnees.taux} />
      <div className="tdb-qualiopi-chiffres">
        <div><b>{donnees.valides}</b><span>indicateurs validés sur {donnees.total}</span></div>
        <div><b className="orange">{donnees.a_completer}</b><span>indicateurs à compléter</span></div>
      </div>
    </div>
  )
}

export function BlocQualiopi() {
  const navigate = useNavigate()
  const [qualiopi, setQualiopi] = useState({ etat: 'chargement', donnees: null })

  useEffect(() => {
    let actif = true
    lireQualiopi()
      .then((donnees) => { if (actif) setQualiopi({ etat: 'ok', donnees }) })
      .catch(() => { if (actif) setQualiopi({ etat: 'erreur', donnees: null }) })
    return () => { actif = false }
  }, [])

  const { etat, donnees } = qualiopi
  const incompletes = etat === 'ok' ? donnees.formations_incompletes : 0
  return (
    <>
      <section className="tdb-qualiopi" aria-labelledby="tdb-qualiopi-titre" aria-busy={etat === 'chargement'}>
        <div className="tdb-qualiopi-tete">
          <span className="tdb-qualiopi-ic"><Pictogramme nom="medaille" /></span>
          <div><h2 id="tdb-qualiopi-titre">Conformité Qualiopi</h2><small>Préparation à l’audit</small></div>
          {etat === 'ok' && (
            <span className={`tdb-etiquette${donnees.etiquette === A_RENFORCER ? ' renforcer' : ''}`}>{donnees.etiquette}</span>
          )}
        </div>
        <Milieu etat={etat} donnees={donnees} />
      </section>
      {incompletes > 0 && (
        <ul className="tdb-liste tdb-incompletes">
          <LigneAction action={{ nombre: incompletes, titre: incompletes > 1 ? 'Formations incomplètes' : 'Formation incomplète',
            detail: 'Preuves manquantes', bouton: 'Compléter', icone: 'document', couleur: '#C2410C', fond: '#FFF7ED' }}
          onClick={() => navigate('/formations', { state: { filtre: FILTRE_INCOMPLETES } })} />
        </ul>
      )}
    </>
  )
}
