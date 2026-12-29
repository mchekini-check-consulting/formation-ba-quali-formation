import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import Icone from '../components/Icone'
import { Modal } from '../components/Modal'
import { destinationCreation, EXEMPLES, modelesLibres, motDuType, refusCreation, TYPES_ELEMENT } from './reglesCreerDocument'
import { listerFormationsActives } from './serviceApi'
import { FEUILLE_EMARGEMENT } from './bibliotheque'
import { ChampsQuizIa, OptionIa } from './CreerQuizIa'
import { DEPART_IA, departEffectif, genererQuizFormation, REGLAGES_IA, useQuizIaFormation } from './reglesQuizIaFormation'

// Bibliothèque « Créer un document » (maquette prototype-bibliotheque, fenêtre crModal ; RG-M30) : depuis l'accueil
// (champ Formation) ou depuis le dossier d'une formation (formation déjà choisie, son nom dans le titre).
// Rien n'est créé ici (RG-M33) : « Créer » ouvre l'éditeur ; l'élément est créé à son premier « Enregistrer ».

// « Quel document ? » : 3 cartes en boutons radio (une seule choisie) ; flèches du clavier pour passer de l'une à l'autre
function ChoixType({ type, onChoisir }) {
  const boutons = useRef([])
  function clavier(e) {
    const sens = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]
    if (!sens) return
    e.preventDefault()
    const i = (TYPES_ELEMENT.findIndex((t) => t.valeur === type) + sens + TYPES_ELEMENT.length) % TYPES_ELEMENT.length
    onChoisir(TYPES_ELEMENT[i].valeur)
    boutons.current[i]?.focus()
  }
  return (
    <div className="crd-types" role="radiogroup" aria-labelledby="crd-type-titre" tabIndex={-1} onKeyDown={clavier}>
      {TYPES_ELEMENT.map((t, i) => (
        <button key={t.valeur} type="button" role="radio" aria-checked={type === t.valeur} tabIndex={type === t.valeur ? 0 : -1}
          ref={(b) => { boutons.current[i] = b }} className={`crd-type${type === t.valeur ? ' on' : ''}`}
          onClick={() => onChoisir(t.valeur)}>
          <Icone nom={t.icone} taille={18} />
          <b>{t.libelle}</b>
          <span>{t.aide}</span>
        </button>
      ))}
    </div>
  )
}

// « Point de départ » : à partir de zéro, ou de la Bibliothèque (désactivé si tous les modèles existent déjà, RG-M30) ;
// SCRUM-312 : pour un quiz, « ✦ Avec l'IA » en premier
function ChoixDepart({ type, depart, libres, ia, onChoisir }) {
  const mot = motDuType(type)
  const tousPris = Boolean(libres) && libres.length === 0
  const aide = tousPris
    ? 'Tous les modèles existent déjà pour cette formation.'
    : `Une copie d’un ${type === 'DOCUMENT' ? 'document type' : mot}, que vous adaptez.`
  return (
    <fieldset className="field crd-departs">
      <legend className="crd-libelle">Point de départ</legend>
      <OptionIa ia={ia} depart={depart} onChoisir={onChoisir} />
      <label className="crd-depart">
        <input type="radio" name="crd-depart" value="ZERO" checked={depart === 'ZERO'} onChange={() => onChoisir('ZERO')} />
        <b>À partir de zéro</b>
        <span className="crd-aide">Un {mot} vide, propre à cette formation.</span>
      </label>
      <label className="crd-depart">
        <input type="radio" name="crd-depart" value="BIBLIOTHEQUE" checked={depart === 'BIBLIOTHEQUE'} disabled={!libres?.length}
          onChange={() => onChoisir('BIBLIOTHEQUE')} />
        <b>À partir de la Bibliothèque</b>
        <span className="crd-aide">{aide}</span>
      </label>
    </fieldset>
  )
}

// Champ de la fenêtre avec son message d'erreur sous le champ (`role="alert"`)
function Erreur({ id, message }) {
  return message ? <p className="mod-erreur" id={id} role="alert">{message}</p> : null
}

function ChampModele({ libres, modele, erreur, onChoisir }) {
  return (
    <div className="field">
      <label htmlFor="crd-modele">Modèle</label>
      <select id="crd-modele" value={modele} onChange={(e) => onChoisir(e.target.value)}
        aria-describedby={erreur ? 'crd-erreur-modele' : undefined}>
        {(libres || []).map((m) => <option key={m.valeur} value={m.valeur}>{m.nom}</option>)}
      </select>
      <Erreur id="crd-erreur-modele" message={erreur} />
    </div>
  )
}

// « À partir de zéro » : nom (le curseur y est à l'ouverture, critère 12) et, pour un document, la case signature
// SCRUM-267 (RG-M30) : une copie de la feuille d'émargement a un nom (une formation peut en avoir plusieurs)
function ChampNomFeuille({ nom, erreur, onNom }) {
  return (
    <div className="field">
      <label htmlFor="crd-nom-feuille">Nom de ce modèle de feuille</label>
      <input id="crd-nom-feuille" value={nom} placeholder="Ex. Feuille salle de Lyon" maxLength={150}
        aria-invalid={Boolean(erreur)} onChange={(e) => onNom(e.target.value)} />
      {erreur && <p className="mod-erreur" role="alert">{erreur}</p>}
    </div>
  )
}

function ChampsZero({ type, nom, signe, erreur, onNom, onSigne }) {
  return (
    <>
      <div className="field">
        <label htmlFor="crd-nom">Nom du {motDuType(type)}</label>
        <input id="crd-nom" autoFocus value={nom} placeholder={EXEMPLES[type]} maxLength={150}
          aria-invalid={Boolean(erreur)} aria-describedby={erreur ? 'crd-erreur-nom' : undefined}
          onChange={(e) => onNom(e.target.value)} />
        <Erreur id="crd-erreur-nom" message={erreur} />
      </div>
      {type === 'DOCUMENT' && (
        <label className="crd-signe">
          <input type="checkbox" checked={signe} onChange={(e) => onSigne(e.target.checked)} />
          <b>Ce document doit être signé</b>
          <span className="crd-aide">Ajoute la partie « Signature électronique » (signataires, ordre).</span>
        </label>
      )}
    </>
  )
}

function ChampFormation({ formations, choisie, onChoisir }) {
  if (!formations?.length) return null
  return (
    <div className="field">
      <label htmlFor="crd-formation">Formation</label>
      <select id="crd-formation" value={choisie} onChange={(e) => onChoisir(e.target.value)}>
        {formations.map((f) => <option key={f.id} value={f.id}>{f.intitule}</option>)}
      </select>
    </div>
  )
}

// Formations proposées (accueil seulement) et modèles libres de la formation et du type choisis
function useChoixFenetre(formation, type) {
  const [formations, setFormations] = useState(formation ? [formation] : null)
  const [choisie, setChoisie] = useState(formation ? String(formation.id) : '')
  // Modèles proposés, rattachés à leur (formation, type) : en changeant de choix, l'ancienne liste n'est plus utilisée
  const [proposes, setProposes] = useState({ cle: null, liste: null })
  const [erreurChargement, setErreurChargement] = useState(null)

  useEffect(() => {
    if (formation) return undefined
    let actif = true
    listerFormationsActives().then((liste) => {
      if (!actif) return
      setFormations(liste)
      setChoisie(liste.length ? String(liste[0].id) : '')
    }).catch((e) => { if (actif) setErreurChargement(e.message) })
    return () => { actif = false }
  }, [formation])

  useEffect(() => {
    if (!choisie) return undefined
    let actif = true
    modelesLibres(choisie, type).then((liste) => { if (actif) setProposes({ cle: `${choisie}-${type}`, liste }) })
      .catch((e) => { if (actif) setErreurChargement(e.message) })
    return () => { actif = false }
  }, [choisie, type])

  const libres = proposes.cle === `${choisie}-${type}` ? proposes.liste : null
  return { formations, choisie, setChoisie, libres, erreurChargement }
}

// « Créer », ou « ✨ Générer le quiz » (SCRUM-312) : cercle qui tourne et « L'IA prépare le quiz… » pendant l'appel
function BoutonCreer({ ia, enCours, disabled, onClick }) {
  if (!ia) return <button type="button" className="btn btn-primary btn-sm" onClick={onClick} disabled={disabled}>Créer</button>
  return (
    <button type="button" className="btn btn-ia btn-sm" onClick={onClick} disabled={disabled || enCours} aria-busy={enCours}>
      {enCours ? <><span className="ia-tourne" aria-hidden="true"></span>L’IA prépare le quiz…</> : '✨ Générer le quiz'}
    </button>
  )
}

// `formation` : { id, intitule } déjà choisie (dossier de la formation), sinon null (accueil : liste des formations)
export function FenetreCreerDocument({ formation = null, onFermer }) {
  const navigate = useNavigate()
  const [type, setType] = useState('DOCUMENT')
  const [departChoisi, setDepart] = useState('ZERO')
  const [modeleChoisi, setModele] = useState('')
  const [nom, setNom] = useState('')
  const [signe, setSigne] = useState(false)
  const [erreurs, setErreurs] = useState({})
  const { formations, choisie, setChoisie, libres, erreurChargement } = useChoixFenetre(formation, type)
  // SCRUM-312 : quiz avec l'IA (choisi par défaut pour un quiz), réglages et génération en cours
  const ia = useQuizIaFormation(choisie, type)
  const [reglagesIa, setReglagesIa] = useState(REGLAGES_IA)
  const [enCours, setEnCours] = useState(false)
  // Plus aucun modèle libre : « À partir de zéro » ; modèle par défaut : le premier proposé
  const depart = departEffectif(departChoisi, ia, libres)
  const modele = libres?.some((m) => m.valeur === modeleChoisi) ? modeleChoisi : (libres?.[0]?.valeur ?? '')
  const changer = (modifier) => (valeur) => { modifier(valeur); setErreurs({}) }

  const choisirType = (valeur) => { setType(valeur); if (valeur === 'QUIZ') setDepart(DEPART_IA); setErreurs({}) }
  async function genererIa() {
    setEnCours(true)
    setErreurs({})
    try {
      const { lien, etat } = await genererQuizFormation(ia.formation, reglagesIa)
      void navigate(lien, { state: etat })
    } catch (e) {
      setErreurs({ ia: e.message })
      setEnCours(false)
    }
  }

  function creer() {
    if (depart === DEPART_IA) { void genererIa(); return }
    const refus = refusCreation({ depart, nom, modele, type })
    if (refus) { setErreurs(refus); return }
    const intitule = formations.find((f) => String(f.id) === choisie)?.intitule
    const { lien, etat } = destinationCreation({ formation: { id: Number(choisie), intitule }, type, depart, modele, nom, signe })
    void navigate(lien, etat ? { state: etat } : undefined)
  }

  return (
    <Modal onFermer={() => { if (!enCours) onFermer() }}>
      <dialog open className="mod-fenetre crd-fenetre" aria-modal="true" aria-labelledby="crd-titre">
        <div className="mod-dup-corps crd-corps">
          <h2 id="crd-titre">Créer un document{formation && ` · ${formation.intitule}`}</h2>
          <Erreur message={erreurChargement} />
          {formations?.length === 0 && <p className="mod-dup-aucune">Aucune formation : créez d’abord une formation.</p>}
          {!formation && <ChampFormation formations={formations} choisie={choisie} onChoisir={changer(setChoisie)} />}
          <div className="field">
            <span className="crd-libelle" id="crd-type-titre">Quel document ?</span>
            <ChoixType type={type} onChoisir={choisirType} />
          </div>
          <ChoixDepart type={type} depart={depart} libres={libres} ia={ia} onChoisir={changer(setDepart)} />
          {depart === 'BIBLIOTHEQUE' && <ChampModele libres={libres} modele={modele} erreur={erreurs.modele} onChoisir={changer(setModele)} />}
          {depart === 'BIBLIOTHEQUE' && modele === FEUILLE_EMARGEMENT && (
            <ChampNomFeuille nom={nom} erreur={erreurs.nom} onNom={changer(setNom)} />
          )}
          {depart === DEPART_IA && (
            <ChampsQuizIa formation={ia.formation} reglages={reglagesIa} erreur={erreurs.ia}
              onReglages={(r) => { setReglagesIa((x) => ({ ...x, ...r })); setErreurs({}) }} />
          )}
          {depart === 'ZERO' && (
            <ChampsZero type={type} nom={nom} signe={signe} erreur={erreurs.nom} onNom={changer(setNom)} onSigne={setSigne} />
          )}
        </div>
        <footer className="mod-fenetre-pied">
          <button type="button" className="btn btn-line btn-sm" onClick={onFermer} disabled={enCours}>Annuler</button>
          <BoutonCreer ia={depart === DEPART_IA} enCours={enCours} disabled={!choisie} onClick={creer} />
        </footer>
      </dialog>
    </Modal>
  )
}
