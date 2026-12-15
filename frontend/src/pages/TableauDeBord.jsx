import { useEffect, useId, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { EnTetePage } from '../components/EnTetePage'
import { useToast } from '../components/toastContext'
import { compteConnecte } from '../compte/serviceCompte'
import { BlocActions, LigneAction } from '../tableauDeBord/BlocActions'
import { CARTES, GRAPHIQUES, PERIODE_PAR_DEFAUT, PERIODES, QUALIOPI } from '../tableauDeBord/donneesExemple'
import { courbeLissee, evolution, kiloEuros, nombre, positions } from '../tableauDeBord/graphique'
import { Pictogramme } from '../tableauDeBord/Pictogramme'
import { lireIndicateurs } from '../tableauDeBord/serviceTableauDeBord'
import '../tableauDeBord/tableauDeBord.css'

// SCRUM-280 : tableau de bord selon Prototype-tableau-de-bord (affichage seulement, données d'exemple de
// tableauDeBord/donneesExemple.js). À gauche : 3 cartes et le graphique des 6 derniers mois ; à droite : Conformité
// Qualiopi et Actions à traiter. Le titre « Bonjour <prénom> » et le choix de la période vont dans la barre du haut.
// SCRUM-281 : taux de remplissage et de présence lus sur le serveur pour la période choisie (RG07 « Nouveau », RG08
// « Aucune session sur la période », RG09 « provisoire ») ; le chiffre d'affaires reste en exemple.
// SCRUM-282 : « Actions à traiter » calculées par le serveur (tableauDeBord/BlocActions.jsx), sans période.

// « nassiba » → « Nassiba »
const prenomAffiche = (compte) => {
  const prenom = (compte?.prenom || '').trim()
  return prenom ? prenom.charAt(0).toUpperCase() + prenom.slice(1) : ''
}

// Messages des cartes de taux (SCRUM-281), selon ce que la carte affiche
const NOTES = { indisponible: 'Taux indisponible pour le moment', vide: 'Aucune session sur la période' }

// Ce que montre une carte : 'attente' (premier chargement), 'indisponible' (erreur), 'vide' (RG08) ou 'chiffre'
function affichage(taux, etat) {
  if (etat === 'chargement' && !taux) return 'attente'
  if (etat === 'erreur' || !taux) return 'indisponible'
  return taux.aucune_donnee ? 'vide' : 'chiffre'
}

// Texte lu par le lecteur d'écran (la carte reçoit le focus au clavier)
function libelleCarte(carte, taux, mode, ev) {
  if (mode === 'attente') return `${carte.titre} : chargement`
  if (mode !== 'chiffre') return `${carte.titre} : ${NOTES[mode]}`
  const morceaux = [`${carte.titre} : ${nombre(taux.valeur)} ${carte.unite}`, ev ? ev.texte : 'Nouveau']
  if (taux.provisoire) morceaux.push('provisoire')
  return morceaux.join(', ')
}

// Évolution en haut à droite ; RG07 : sans valeur sur la période précédente, « Nouveau » à sa place
function Pastille({ ev }) {
  if (!ev) return <span className="tdb-evolution tdb-nouveau"><Pictogramme nom="etincelles" taille={12} />Nouveau</span>
  return <span className="tdb-evolution"><Pictogramme nom={ev.hausse ? 'hausse' : 'baisse'} taille={12} epaisseur={2.5} />{ev.texte}</span>
}

// Le chiffre ; en attente : barre pâle ; sans valeur : « — »
function Valeur({ mode, taux, unite }) {
  if (mode === 'attente') return <div className="tdb-nombre tdb-attente" aria-hidden="true"><span /></div>
  if (mode === 'chiffre') return <div className="tdb-nombre">{nombre(taux.valeur)}<small>{unite}</small></div>
  return <div className="tdb-nombre tdb-sans-valeur">—</div>
}

// Une des 3 cartes : icône pleine, évolution (toujours dans la carte), chiffre, titre. `taux` : {valeur, precedente,
// provisoire, aucune_donnee} ; `etat` : 'ok', 'chargement' (attente discrète) ou 'erreur'
function Carte({ carte, taux, etat = 'ok' }) {
  const mode = affichage(taux, etat)
  const chiffre = mode === 'chiffre'
  const ev = chiffre && taux.precedente !== null ? evolution(taux.valeur, taux.precedente, carte.evolution) : null
  const note = NOTES[mode]
  return (
    <article className={`tdb-carte${etat === 'chargement' ? ' en-attente' : ''}`} style={{ '--k': carte.couleur }} tabIndex={0}
      aria-label={libelleCarte(carte, taux, mode, ev)} aria-busy={etat === 'chargement'}>
      <div className="tdb-carte-haut">
        <span className="tdb-carte-ic"><Pictogramme nom={carte.icone} taille={22} /></span>
        {chiffre && <Pastille ev={ev} />}
      </div>
      <Valeur mode={mode} taux={taux} unite={carte.unite} />
      <div className="tdb-carte-titre">{carte.titre}</div>
      {chiffre && taux.provisoire && <div className="tdb-provisoire"><Pictogramme nom="horloge" taille={12} />provisoire</div>}
      {note && <div className={`tdb-note${mode === 'indisponible' ? ' erreur' : ''}`}>{note}</div>}
    </article>
  )
}

// Chiffre d'affaires d'exemple de la période, au format des taux du serveur
const tauxExemple = ([valeur, precedente]) => ({ valeur, precedente, provisoire: false, aucune_donnee: false })

// Taille du cadre du graphique (dessin à sa taille réelle : textes lisibles, pas de vide) ; 820 × 450 sans mesure
function useTailleCadre() {
  const ref = useRef(null)
  const [taille, setTaille] = useState({ largeur: 820, hauteur: 450 })
  useEffect(() => {
    const cadre = ref.current
    if (!cadre || typeof ResizeObserver === 'undefined') return undefined
    const observateur = new ResizeObserver(() => {
      if (cadre.clientWidth && cadre.clientHeight) setTaille({ largeur: cadre.clientWidth, hauteur: cadre.clientHeight })
    })
    observateur.observe(cadre)
    return () => observateur.disconnect()
  }, [])
  return [ref, taille]
}

// Courbe des 6 derniers mois : valeur au-dessus de chaque point, mois en cours en point plein, prévu en pointillés
function Courbe({ graphique, largeur, hauteur }) {
  const id = `tdb-aire-${useId().replace(/:/g, '')}`
  const { bas, zone, points, prevu } = positions(graphique, largeur, hauteur)
  const libelle = (v) => (graphique.enEuros ? kiloEuros(v) : String(v))
  const trace = courbeLissee(points)
  const dernier = points[points.length - 1]
  return (
    <svg className="tdb-courbe" viewBox={`0 0 ${largeur} ${hauteur}`} role="img" aria-label={graphique.titre}>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#2B7A8C" stopOpacity=".22" />
          <stop offset="1" stopColor="#2B7A8C" stopOpacity="0" />
        </linearGradient>
      </defs>
      {[0, 0.5, 1].map((f) => <line key={f} x1="0" x2={largeur} y1={bas - f * zone} y2={bas - f * zone} stroke="#F1F5F9" />)}
      <path d={`${trace} L${dernier[0]},${bas} L${points[0][0]},${bas}Z`} fill={`url(#${id})`} />
      <path d={trace} fill="none" stroke="#0E4A5C" strokeWidth="3" strokeLinecap="round" />
      {prevu && (
        <g className="tdb-prevu">
          <line x1={prevu.x} x2={prevu.x} y1={dernier[1]} y2={prevu.y} stroke="#7FB8C6" strokeWidth="3" strokeDasharray="3 6" strokeLinecap="round" />
          <circle cx={prevu.x} cy={prevu.y} r="5" fill="#fff" stroke="#7FB8C6" strokeWidth="2.5" />
          <text x={prevu.x - 12} y={prevu.y + 4} textAnchor="end">prévu {libelle(prevu.valeur)}</text>
        </g>
      )}
      {graphique.mois.map((m, i) => {
        const fin = i === graphique.mois.length - 1
        return (
          <g key={m[0]}>
            <circle cx={points[i][0]} cy={points[i][1]} r={fin ? 6 : 4} fill={fin ? '#0E4A5C' : '#fff'} stroke="#0E4A5C" strokeWidth="2.5" />
            <text className="tdb-valeur" x={points[i][0]} y={points[i][1] - 12} textAnchor="middle">{libelle(m[1])}</text>
            <text className={`tdb-mois${fin ? ' actuel' : ''}`} x={points[i][0]} y={bas + 24} textAnchor="middle">{m[0]}</text>
          </g>
        )
      })}
    </svg>
  )
}

// Cercle « 75 % conforme » (80 px : le tableau de bord tient sur un écran)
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
        <circle cx={taille / 2} cy={taille / 2} r={rayon} fill="none" stroke={`url(#${id})`} strokeWidth={trait} strokeLinecap="round"
          strokeDasharray={`${(tour * pourcentage) / 100} ${tour}`} transform={`rotate(-90 ${taille / 2} ${taille / 2})`} />
      </svg>
      <div className="tdb-anneau-texte"><b>{pourcentage} %</b><span>conforme</span></div>
    </div>
  )
}

function TableauDeBord() {
  const [prenom, setPrenom] = useState('')
  const [periode, setPeriode] = useState(PERIODE_PAR_DEFAUT)
  const [mesure, setMesure] = useState('ca')
  // SCRUM-281 : taux du serveur, relus à l'ouverture et à chaque changement de période ; tant que la réponse de la
  // période choisie n'est pas arrivée : attente (les taux précédents restent affichés, grisés)
  const [indicateurs, setIndicateurs] = useState({ periode: null, etat: 'chargement', donnees: null })
  // SCRUM-280 (corrections) : page d'arrivée après la connexion, la création du compte et la première connexion. Le
  // message d'arrivée (« Vous êtes connecté… », « Bienvenue… ») s'affiche en bas de l'écran : il ne décale pas la page
  const messageArrivee = useLocation().state?.message
  const toast = useToast()
  useEffect(() => {
    if (messageArrivee) toast(messageArrivee)
  }, [messageArrivee, toast])

  useEffect(() => {
    let actif = true
    compteConnecte().then((c) => { if (actif) setPrenom(prenomAffiche(c)) })
    return () => { actif = false }
  }, [])

  useEffect(() => {
    let actif = true
    lireIndicateurs(periode)
      .then((donnees) => { if (actif) setIndicateurs({ periode, etat: 'ok', donnees }) })
      .catch(() => { if (actif) setIndicateurs({ periode, etat: 'erreur', donnees: null }) })
    return () => { actif = false }
  }, [periode])

  const etatTaux = indicateurs.periode === periode ? indicateurs.etat : 'chargement'
  const p = PERIODES.find((x) => x.code === periode)
  const graphique = GRAPHIQUES[mesure]
  const [cadre, taille] = useTailleCadre()

  return (
    <div className="tdb">
      <EnTetePage titre={prenom ? `Bonjour ${prenom}` : 'Bonjour'}>
        <div className="tdb-segments" role="group" aria-label="Période">
          {PERIODES.map((x) => (
            <button key={x.code} type="button" className={x.code === periode ? 'actif' : ''} aria-pressed={x.code === periode}
              onClick={() => setPeriode(x.code)}>{x.libelle}</button>
          ))}
        </div>
      </EnTetePage>

      <div className="tdb-grille">
        <div className="tdb-gauche">
          <section className="tdb-cartes" aria-label="Chiffres clés">
            {CARTES.map((c) => (c.cle === 'chiffreAffaires'
              ? <Carte key={c.cle} carte={c} taux={tauxExemple(p.chiffreAffaires)} />
              : <Carte key={c.cle} carte={c} taux={indicateurs.donnees?.[c.cle]} etat={etatTaux} />))}
          </section>

          <section className="tdb-bloc tdb-graphique" aria-labelledby="tdb-graphique-titre">
            <div className="tdb-graphique-tete">
              <span className="tdb-graphique-ic"><Pictogramme nom="courbe" taille={12} epaisseur={2.5} /></span>
              <div className="tdb-graphique-titres">
                <h2 id="tdb-graphique-titre">{graphique.titre}</h2>
                <p>{graphique.sousTitre}</p>
              </div>
              <div className="tdb-mini" role="group" aria-label="Courbe affichée">
                {Object.entries(GRAPHIQUES).map(([code, g]) => (
                  <button key={code} type="button" className={code === mesure ? 'actif' : ''} aria-pressed={code === mesure}
                    onClick={() => setMesure(code)}>{g.bouton}</button>
                ))}
              </div>
            </div>
            <div className="tdb-graphique-dessin" ref={cadre}><Courbe graphique={graphique} largeur={taille.largeur} hauteur={taille.hauteur} /></div>
          </section>
        </div>

        <div className="tdb-bloc tdb-droite">
          <section className="tdb-qualiopi" aria-labelledby="tdb-qualiopi-titre">
            <div className="tdb-qualiopi-tete">
              <span className="tdb-qualiopi-ic"><Pictogramme nom="medaille" /></span>
              <div><h2 id="tdb-qualiopi-titre">Conformité Qualiopi</h2><small>Préparation à l’audit</small></div>
              <span className="tdb-etiquette">{QUALIOPI.etat}</span>
            </div>
            <div className="tdb-qualiopi-milieu">
              <Anneau pourcentage={QUALIOPI.pourcentage} />
              <div className="tdb-qualiopi-chiffres">
                <div><b>{QUALIOPI.valides}</b><span>indicateurs validés sur {QUALIOPI.total}</span></div>
                <div><b className="orange">{QUALIOPI.aCompleter}</b><span>indicateurs à compléter</span></div>
              </div>
            </div>
          </section>
          <ul className="tdb-liste tdb-incompletes">
            <LigneAction action={{ nombre: QUALIOPI.formationsIncompletes, titre: 'Formations incomplètes', detail: 'Preuves manquantes',
              bouton: 'Compléter', icone: 'document', couleur: '#C2410C', fond: '#FFF7ED' }} />
          </ul>

          <BlocActions />
        </div>
      </div>
    </div>
  )
}

export default TableauDeBord
