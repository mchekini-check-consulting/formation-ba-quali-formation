import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import Icone from '../components/Icone'
import { Modal } from '../components/Modal'
import { lienModeleFormation, lienNouveauDocumentFormation, lienNouveauFormulaireFormation, lienNouvelleCopie } from './bibliotheque'
import { EXEMPLES, MESSAGE_MODELE, messageNom, modelesLibres, motDuType, TYPES_ELEMENT } from './reglesCreerDocument'
import { listerFormationsActives } from './serviceApi'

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

// `formation` : { id, intitule } déjà choisie (dossier de la formation), sinon null (accueil : liste des formations)
export function FenetreCreerDocument({ formation = null, onFermer }) {
  const navigate = useNavigate()
  const [formations, setFormations] = useState(formation ? [formation] : null)
  const [choisie, setChoisie] = useState(formation ? String(formation.id) : '')
  const [type, setType] = useState('DOCUMENT')
  const [depart, setDepart] = useState('ZERO')
  // Modèles proposés, rattachés à leur (formation, type) : en changeant de choix, l'ancienne liste n'est plus utilisée
  const [proposes, setProposes] = useState({ cle: null, liste: null })
  const [modele, setModele] = useState('')
  const [nom, setNom] = useState('')
  const [signe, setSigne] = useState(false)
  const [erreurs, setErreurs] = useState({})
  const [erreurChargement, setErreurChargement] = useState(null)
  const mot = motDuType(type)
  const cle = `${choisie}-${type}`
  const libres = proposes.cle === cle ? proposes.liste : null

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
    modelesLibres(choisie, type).then((liste) => {
      if (!actif) return
      setProposes({ cle: `${choisie}-${type}`, liste })
      setModele(liste.length ? liste[0].valeur : '')
      if (liste.length === 0) setDepart('ZERO') // « À partir de la Bibliothèque » désactivé (RG-M30)
    }).catch((e) => { if (actif) setErreurChargement(e.message) })
    return () => { actif = false }
  }, [choisie, type])

  function choisirType(valeur) {
    setType(valeur)
    setErreurs({})
  }

  function creer() {
    if (depart === 'ZERO' && !nom.trim()) { setErreurs({ nom: messageNom(type) }); return }
    if (depart === 'BIBLIOTHEQUE' && !modele) { setErreurs({ modele: MESSAGE_MODELE }); return }
    const intitule = formations.find((f) => String(f.id) === choisie)?.intitule
    if (depart === 'BIBLIOTHEQUE') {
      void navigate(type === 'DOCUMENT' ? `${lienModeleFormation(choisie, modele)}/nouveau` : lienNouvelleCopie(choisie, modele))
      return
    }
    const etat = { nom: nom.trim(), signe: type === 'DOCUMENT' && signe, formation: { id: Number(choisie), intitule } }
    void navigate(type === 'DOCUMENT' ? lienNouveauDocumentFormation(choisie) : lienNouveauFormulaireFormation(choisie, type), { state: etat })
  }

  const aucuneFormation = formations && formations.length === 0
  const bibliothequePossible = Boolean(libres && libres.length)
  return (
    <Modal onFermer={onFermer}>
      <dialog open className="mod-fenetre crd-fenetre" aria-modal="true" aria-labelledby="crd-titre">
        <div className="mod-dup-corps crd-corps">
          <h2 id="crd-titre">Créer un document{formation && ` · ${formation.intitule}`}</h2>
          {erreurChargement && <p className="mod-erreur" role="alert">{erreurChargement}</p>}
          {aucuneFormation && <p className="mod-dup-aucune">Aucune formation : créez d’abord une formation.</p>}
          {!formation && formations && formations.length > 0 && (
            <div className="field">
              <label htmlFor="crd-formation">Formation</label>
              <select id="crd-formation" value={choisie} onChange={(e) => { setChoisie(e.target.value); setErreurs({}) }}>
                {formations.map((f) => <option key={f.id} value={f.id}>{f.intitule}</option>)}
              </select>
            </div>
          )}
          <div className="field">
            <span className="crd-libelle" id="crd-type-titre">Quel document ?</span>
            <ChoixType type={type} onChoisir={choisirType} />
          </div>
          <fieldset className="field crd-departs">
            <legend className="crd-libelle">Point de départ</legend>
            <label className="crd-depart">
              <input type="radio" name="crd-depart" value="ZERO" checked={depart === 'ZERO'} onChange={() => { setDepart('ZERO'); setErreurs({}) }} />
              <b>À partir de zéro</b>
              <span className="crd-aide">Un {mot} vide, propre à cette formation.</span>
            </label>
            <label className="crd-depart">
              <input type="radio" name="crd-depart" value="BIBLIOTHEQUE" checked={depart === 'BIBLIOTHEQUE'} disabled={!bibliothequePossible}
                onChange={() => { setDepart('BIBLIOTHEQUE'); setErreurs({}) }} />
              <b>À partir de la Bibliothèque</b>
              <span className="crd-aide">
                {libres && !libres.length
                  ? 'Tous les modèles existent déjà pour cette formation.'
                  : `Une copie d’un ${type === 'DOCUMENT' ? 'document type' : mot}, que vous adaptez.`}
              </span>
            </label>
          </fieldset>
          {depart === 'BIBLIOTHEQUE' && (
            <div className="field">
              <label htmlFor="crd-modele">Modèle</label>
              <select id="crd-modele" value={modele} onChange={(e) => { setModele(e.target.value); setErreurs({}) }}
                aria-describedby={erreurs.modele ? 'crd-erreur-modele' : undefined}>
                {(libres || []).map((m) => <option key={m.valeur} value={m.valeur}>{m.nom}</option>)}
              </select>
              {erreurs.modele && <p className="mod-erreur" id="crd-erreur-modele" role="alert">{erreurs.modele}</p>}
            </div>
          )}
          {depart === 'ZERO' && (
            <div className="field">
              <label htmlFor="crd-nom">Nom du {mot}</label>
              {/* Accessibilité (critère 12) : le curseur est dans le champ Nom à l'ouverture */}
              <input id="crd-nom" autoFocus value={nom} placeholder={EXEMPLES[type]} maxLength={150}
                aria-invalid={Boolean(erreurs.nom)} aria-describedby={erreurs.nom ? 'crd-erreur-nom' : undefined}
                onChange={(e) => { setNom(e.target.value); setErreurs({}) }} />
              {erreurs.nom && <p className="mod-erreur" id="crd-erreur-nom" role="alert">{erreurs.nom}</p>}
            </div>
          )}
          {depart === 'ZERO' && type === 'DOCUMENT' && (
            <label className="crd-signe">
              <input type="checkbox" checked={signe} onChange={(e) => setSigne(e.target.checked)} />
              <b>Ce document doit être signé</b>
              <span className="crd-aide">Ajoute la partie « Signature électronique » (signataires, ordre).</span>
            </label>
          )}
        </div>
        <footer className="mod-fenetre-pied">
          <button type="button" className="btn btn-line btn-sm" onClick={onFermer}>Annuler</button>
          <button type="button" className="btn btn-primary btn-sm" onClick={creer} disabled={!choisie}>Créer</button>
        </footer>
      </dialog>
    </Modal>
  )
}
