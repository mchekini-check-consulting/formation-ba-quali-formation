import { useEffect, useRef, useState } from 'react'
import Icone from '../components/Icone'
import { Modal } from '../components/Modal'
import SuggestionEmail from '../components/SuggestionEmail'
import { useVerificationEmail } from '../components/verificationEmail'
import { ajouterDocumentFormateur, creerFormateur, ficheFormateur, modifierFormateur } from '../sessions/serviceApi'
import {
  ACCEPT, CV, DANS_LES_DOCUMENTS, DIPLOME, MAXIMUM, PH_TITRE, SOUS_TRAITANT, STATUTS_FORMATEUR, tailleFr, TITRE_MAX, trierFichiers,
  verifierFormateur,
} from './formateurs'
import '../apprenants/apprenants.css'
import './formateurs.css'

const VIDE = { prenom: '', nom: '', email: '', telephone: '', specialites: '', statut: '', numero_nda: '' }
// SCRUM-295 : formateur ouvert en modification -> valeurs du formulaire (les champs absents restent vides)
const valeursDe = (formateur) => Object.fromEntries(Object.keys(VIDE).map((k) => [k, formateur?.[k] ?? '']))
const AIDE_FICHIERS = 'Facultatif · PDF, JPG, PNG ou Word · 10 Mo maximum'

// Un champ : libellé (astérisque si obligatoire), saisie, puis le message d'erreur ou, à défaut, l'aide
export function Champ({ id, label, obligatoire, aide, erreur, children }) {
  return (
    <div className="app-champ">
      <label className="app-lbl" htmlFor={id}>{label}{obligatoire && <span aria-hidden="true"> *</span>}</label>
      {children}
      {erreur
        ? <span className="app-err" id={`${id}-err`}>{erreur}</span>
        : aide && <span className="app-aide" id={`${id}-aide`}>{aide}</span>}
    </div>
  )
}

// Fichiers d'un type (CV ou diplômes) : ceux déjà ajoutés (nom, taille, croix pour les retirer), puis la zone
// « Glissez un fichier ici ou importez-le » (masquée quand le CV est ajouté), puis les refus ou l'aide.
function Documents({ type, titre, fichiers, refus, onDeposer, onRetirer, deja = [] }) {
  const [survol, setSurvol] = useState(false)
  const id = `frm-${type.toLowerCase()}`
  const deposer = (e) => {
    e.preventDefault()
    setSurvol(false)
    onDeposer([...e.dataTransfer.files])
  }
  return (
    <div className="app-champ" role="group" aria-labelledby={`${id}-titre`}>
      <span className="app-lbl" id={`${id}-titre`}>{titre}</span>
      {/* SCRUM-295 : documents déjà enregistrés (modification) : affichés, comptés dans la limite, non retirables ici */}
      {deja.length > 0 && (
        <ul className="frm-fichiers" aria-label={`${titre} déjà enregistrés`}>
          {deja.map((d) => (
            <li key={d.id} className="frm-fichier">
              <Icone nom="doc" taille={20} />
              <b>{d.nom_fichier}</b>
              <span className="frm-taille">{tailleFr(d.taille)}</span>
            </li>
          ))}
        </ul>
      )}
      {fichiers.length > 0 && (
        <ul className="frm-fichiers" aria-label={titre}>
          {fichiers.map((f, i) => (
            <li key={`${f.name}-${i}`} className="frm-fichier">
              <Icone nom="doc" taille={20} />
              <b>{f.name}</b>
              <span className="frm-taille">{tailleFr(f.size)}</span>
              <button type="button" className="frm-retirer" aria-label={`Retirer ${f.name}`} onClick={() => onRetirer(i)}>
                <Icone nom="x" taille={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {(type === DIPLOME || deja.length + fichiers.length < MAXIMUM[type]) && (
        <div className={`frm-zone${survol ? ' survol' : ''}`} data-testid={`${id}-zone`}
             onDragOver={(e) => { e.preventDefault(); setSurvol(true) }} onDragLeave={() => setSurvol(false)} onDrop={deposer}>
          <Icone nom="up" taille={20} />
          <span>Glissez un fichier ici ou <label htmlFor={id} className="frm-importer">importez-le</label></span>
          <span className="frm-limite">{type === CV ? '1 fichier' : '5 maximum'}</span>
          <input id={id} type="file" className="frm-input" accept={ACCEPT} multiple={type === DIPLOME}
                 aria-label={type === CV ? 'Importer un CV' : 'Importer un diplôme'}
                 onChange={(e) => { onDeposer([...e.target.files]); e.target.value = '' }} />
        </div>
      )}
      {refus.length > 0
        ? <div className="app-err" role="alert" id={`${id}-err`}>{refus.map((r) => <div key={r}>{r}</div>)}</div>
        : <span className="app-aide">{AIDE_FICHIERS}</span>}
    </div>
  )
}

// Fenêtre « Nouveau formateur » (SCRUM-26, complétée par SCRUM-119), la même partout où l'on crée un formateur :
// Identité (prénom, nom, e-mail, téléphone), Statut (statut ; NDA obligatoire si « Sous-traitant »), Documents (CV, diplômes).
// SCRUM-295 : `formateur` donné -> « Modifier le formateur » : même formulaire prérempli ; ses documents déjà enregistrés
// sont affichés et on peut en ajouter ; onCree(formateur modifié, nonEnregistres).
// « Annuler », la croix, Échap ou un clic à côté la ferment sans rien enregistrer.
// onCree(formateur, nonEnregistres) : appelé après l'enregistrement, avec les noms des fichiers qui n'ont pas pu l'être.
// Options de présentation (SCRUM-180, « Créer un formateur » du panneau « Ajouter des formateurs », maquette 04) :
// titre, sousTitre et pied (composant recevant enregistrer et envoi) pour d'autres boutons. Champs, règles, documents et messages restent les
// mêmes. Sans ces options : rien ne change.
export default function PanneauFormateur({ onFermer, onCree, formateur: existant, titre, sousTitre, pied: Pied }) {
  const modification = Boolean(existant)
  const titreAffiche = titre || (modification ? 'Modifier le formateur' : 'Nouveau formateur')
  const [f, setF] = useState(() => (modification ? valeursDe(existant) : VIDE))
  const [deja, setDeja] = useState([]) // documents déjà enregistrés (modification)
  const [erreurs, setErreurs] = useState({})
  const [envoi, setEnvoi] = useState(false)
  const [erreurServeur, setErreurServeur] = useState(null)
  const [fichiers, setFichiers] = useState({ [CV]: [], [DIPLOME]: [] })
  const [refus, setRefus] = useState({ [CV]: [], [DIPLOME]: [] })
  const corps = useRef(null)

  // SCRUM-295 : en modification, la fiche apporte les documents déjà enregistrés
  useEffect(() => {
    if (!existant) return undefined
    let actif = true
    ficheFormateur(existant.id).then((fiche) => { if (actif) setDeja(fiche.documents || []) }).catch(() => {})
    return () => { actif = false }
  }, [existant])
  const dejaDe = (type) => deja.filter((d) => d.type === type)

  const modifier = (k, valeur) => {
    setF({ ...f, [k]: valeur })
    if (erreurs[k]) setErreurs({ ...erreurs, [k]: undefined })
  }
  // Complément SCRUM-208 : domaine vérifié en quittant le champ E-mail
  const email = useVerificationEmail(
    (k, valeur) => { setF((x) => ({ ...x, [k]: valeur })); setErreurs((x) => ({ ...x, [k]: undefined })) },
    (k, message) => setErreurs((x) => ({ ...x, [k]: message })),
  )
  const saisie = (k, aide) => ({
    id: `frm-${k}`, value: f[k], className: `app-inp${erreurs[k] ? ' app-inp-err' : ''}`,
    'aria-invalid': erreurs[k] ? true : undefined,
    'aria-describedby': erreurs[k] ? `frm-${k}-err` : (aide ? `frm-${k}-aide` : undefined),
    onChange: (e) => modifier(k, e.target.value),
  })

  const deposer = (type) => (nouveaux) => {
    const { gardes, refus: refuses } = trierFichiers(nouveaux, type, dejaDe(type).length + fichiers[type].length)
    setFichiers({ ...fichiers, [type]: [...fichiers[type], ...gardes] })
    setRefus({ ...refus, [type]: refuses })
  }
  const retirer = (type) => (index) => {
    setFichiers({ ...fichiers, [type]: fichiers[type].filter((_, i) => i !== index) })
    setRefus({ ...refus, [type]: [] })
  }

  const enregistrer = async () => {
    const e = verifierFormateur(f)
    setErreurs(e)
    setErreurServeur(null)
    if (Object.keys(e).length) return
    setEnvoi(true)
    let formateur
    try {
      formateur = modification ? await modifierFormateur(existant.id, f) : await creerFormateur(f)
    } catch (err) {
      setEnvoi(false)
      const champs = Object.fromEntries(Object.entries(err.champs || {}).filter(([k]) => k in VIDE).map(([k, v]) => [k, [].concat(v)[0]]))
      setErreurs(champs)
      if (!Object.keys(champs).length) setErreurServeur(err.message)
      corps.current?.scrollTo?.({ top: 0 })
      return
    }
    // Les fichiers sont enregistrés un par un, juste après le formateur ; un échec n'annule pas sa création
    const nonEnregistres = []
    for (const type of [CV, DIPLOME]) {
      for (const fichier of fichiers[type]) {
        try {
          await ajouterDocumentFormateur(formateur.id, type, fichier)
        } catch {
          nonEnregistres.push(fichier.name)
        }
      }
    }
    onCree(formateur, nonEnregistres)
  }

  return (
    <Modal onFermer={onFermer} classeFond="pa-fond">
      <dialog open className={`pa app-panneau${Pied ? ' app-panneau-simple' : ''}`} aria-modal="true" aria-labelledby="frm-titre">
        <div className="app-tete">
          {sousTitre ? <div><h2 id="frm-titre">{titreAffiche}</h2><p>{sousTitre}</p></div> : <h2 id="frm-titre">{titreAffiche}</h2>}
          <button type="button" className="app-croix" aria-label="Fermer" onClick={onFermer}><Icone nom="x" taille={18} /></button>
        </div>
        <div className="app-corps" ref={corps}>
          {erreurServeur && <p className="app-alerte" role="alert">{erreurServeur}</p>}
          <section aria-labelledby="frm-identite">
            <h3 id="frm-identite">Identité</h3>
            <div className="app-ligne-champs">
              <Champ id="frm-prenom" label="Prénom" obligatoire erreur={erreurs.prenom}><input autoComplete="off" {...saisie('prenom')} /></Champ>
              <Champ id="frm-nom" label="Nom" obligatoire erreur={erreurs.nom}><input autoComplete="off" {...saisie('nom')} /></Champ>
            </div>
            <Champ id="frm-email" label="E-mail" obligatoire erreur={erreurs.email}><input type="email" autoComplete="off" {...saisie('email')} onBlur={() => email.verifier('email', f.email)} />
              <SuggestionEmail suggestion={email.suggestions.email} onChoisir={() => email.choisir('email')} /></Champ>
            {/* SCRUM-295 : téléphone, facultatif */}
            <Champ id="frm-telephone" label="Téléphone" aide="Facultatif · 10 chiffres" erreur={erreurs.telephone}>
              <input type="tel" inputMode="tel" placeholder="Ex. : 06 12 34 56 78" autoComplete="off" {...saisie('telephone', true)} />
            </Champ>
            {/* SCRUM-298 (RG2) : titre ou qualité, repris par {{formateur_qualites}} dans les documents */}
            <Champ id="frm-specialites" label="Titre ou qualité" obligatoire erreur={erreurs.specialites}
                   aide={`Son métier, son expérience ou ses diplômes. ${DANS_LES_DOCUMENTS}`}>
              <textarea rows={2} maxLength={TITRE_MAX} placeholder={PH_TITRE} {...saisie('specialites', true)} />
            </Champ>
          </section>
          <section aria-labelledby="frm-statut-titre">
            <h3 id="frm-statut-titre">Statut</h3>
            <div className="app-champ">
              <div className="frm-statuts" role="radiogroup" aria-labelledby="frm-statut-titre" aria-describedby="frm-statut-aide">
                {STATUTS_FORMATEUR.map(([valeur, libelle]) => (
                  <label key={valeur} className={`frm-statut${f.statut === valeur ? ' choisi' : ''}`}>
                    <input type="radio" name="frm-statut" value={valeur} checked={f.statut === valeur}
                           onChange={() => modifier('statut', valeur)} />
                    {libelle}
                  </label>
                ))}
              </div>
              <span className="app-aide" id="frm-statut-aide">Facultatif</span>
            </div>
            {f.statut === SOUS_TRAITANT && (
              <Champ id="frm-numero_nda" label="N° de déclaration d’activité (NDA)" obligatoire aide="11 chiffres" erreur={erreurs.numero_nda}>
                <input inputMode="numeric" autoComplete="off" {...saisie('numero_nda', true)} />
              </Champ>
            )}
          </section>
          <section aria-labelledby="frm-documents">
            <h3 id="frm-documents">Documents</h3>
            <Documents type={CV} titre="CV" fichiers={fichiers[CV]} refus={refus[CV]} onDeposer={deposer(CV)} onRetirer={retirer(CV)}
                       deja={dejaDe(CV)} />
            <Documents type={DIPLOME} titre="Diplômes" fichiers={fichiers[DIPLOME]} refus={refus[DIPLOME]}
                       onDeposer={deposer(DIPLOME)} onRetirer={retirer(DIPLOME)} deja={dejaDe(DIPLOME)} />
          </section>
        </div>
        {Pied ? <Pied enregistrer={enregistrer} envoi={envoi} /> : (
          <div className="app-pied">
            <button type="button" className="app-btn app-btn-secondaire" onClick={onFermer}>Annuler</button>
            <button type="button" className="app-btn app-btn-principal" onClick={enregistrer} disabled={envoi}>Enregistrer</button>
          </div>
        )}
      </dialog>
    </Modal>
  )
}
