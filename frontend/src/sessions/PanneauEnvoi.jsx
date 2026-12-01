import { useEffect, useState } from 'react'
import ErreurChargement from '../components/ErreurChargement'
import Icone from '../components/Icone'
import Modal from '../components/Modal'
import { listerFormulaires, listerModeles } from '../modeles/serviceApi'
import {
  CATEGORIES, cleDestinataire, cleElement, corpsEnvoi, destinatairesActuels, elementsBibliotheque, envoiComplet, etapesVisibles,
  filtrerElements, filtrerInscrits, HEURE_PAR_DEFAUT, inscritsParCategorie, messageSansEmail, MODES_ENVOI,
  dateHeurePassee, maintenantParis, MESSAGE_DATE_PASSEE, saisieDepuisEnvoi, sousTitreEnvoi, suggestionPassee, suggestionsDates,
  TYPES_ELEMENT,
} from './regleEnvoi'
import { FenetreChoixModeles } from './FenetreChoixModeles'
import {
  apprenantsSession, dateFr, entreprisesSession, formateursSession, modifierEnvoi, programmerEnvoi,
} from './serviceApi'

// Demande de la BA : en modification, « enregistrer » au lieu de « programmer »
const msgIncomplet = (verbe) => `Complétez les 4 étapes avant ${verbe === 'enregistrer' ? 'd’enregistrer' : 'de programmer'} l’envoi.`

// Étape 1 : recherche d'un document ou questionnaire de la Bibliothèque. Demande de la BA : la liste ne s'affiche qu'à
// partir d'un caractère tapé (ni à l'ouverture ni au clic dans le champ) et disparaît quand le champ est vidé.
function RechercheElement({ elements, choisis, onChoisir }) {
  const [recherche, setRecherche] = useState('')
  const proposes = filtrerElements(elements, recherche, choisis)
  return (
    <div className="pe-recherche">
      <input type="search" className="inp" placeholder="Rechercher un document ou un questionnaire" autoComplete="off"
             aria-label="Rechercher un document ou un questionnaire" aria-describedby="pe-aide-recherche" value={recherche}
             onChange={(e) => setRecherche(e.target.value)} />
      <p className="pe-aide" id="pe-aide-recherche">La recherche s’effectue dans votre Bibliothèque.</p>
      {recherche.trim() && (
        <ul className="pe-propositions" aria-label="Documents et questionnaires de la Bibliothèque">
          {proposes.map((e) => (
            <li key={cleElement(e)}>
              <button type="button" onClick={() => onChoisir(e)}>
                <span>{e.nom}</span><span className="pe-type">{TYPES_ELEMENT[e.type]}</span>
              </button>
            </li>
          ))}
          {proposes.length === 0 && <li className="ns-vide">Aucun document ni questionnaire ne correspond.</li>}
        </ul>
      )}
    </div>
  )
}

// Étape 2 : inscrits d'une catégorie cochée, avec recherche et « Tout sélectionner »
function ListeInscrits({ categorie, personnes, choisis, onBasculer, onToutSelectionner }) {
  const [recherche, setRecherche] = useState('')
  const affichees = filtrerInscrits(personnes, recherche)
  const cles = new Set(choisis.map(cleDestinataire))
  const tous = affichees.length > 0 && affichees.every((p) => cles.has(cleDestinataire(p)))
  return (
    <div className="ns-choix pe-inscrits">
      <div className="ns-choix-haut">
        <span className="ns-recherche">
          <input type="search" className="inp" placeholder="Rechercher" autoComplete="off" aria-label={`Rechercher : ${categorie.libelle}`}
                 value={recherche} onChange={(e) => setRecherche(e.target.value)} />
        </span>
        <label className="pe-tout">
          <input type="checkbox" checked={tous} disabled={affichees.length === 0}
                 onChange={() => onToutSelectionner(affichees, !tous)} />
          Tout sélectionner
        </label>
      </div>
      <ul className="ns-personnes" aria-label={categorie.libelle}>
        {affichees.map((p) => (
          <li key={cleDestinataire(p)} className={cles.has(cleDestinataire(p)) ? 'on' : ''}>
            <label>
              <span className="ns-nom">
                <b>{p.nom}</b>
                {p.email ? <span>{p.email}</span> : <span className="pe-sans-email">Sans adresse e-mail</span>}
              </span>
              <input type="checkbox" checked={cles.has(cleDestinataire(p))} onChange={() => onBasculer(p)} />
            </label>
          </li>
        ))}
        {affichees.length === 0 && <li className="ns-vide">{personnes.length ? 'Aucun résultat.' : 'Personne dans cette session.'}</li>}
      </ul>
    </div>
  )
}

// SCRUM-170 : panneau latéral « Ajouter un envoi », ouvert par « + Ajouter un document ». Quoi (documents types et
// questionnaires de la Bibliothèque, sans les quiz : décision BA), à qui (entreprises, apprenants, formateurs de la
// session), quand (suggestions, date, heure 09:00), comment (Automatique / Me le rappeler). Chaque étape s'affiche quand
// la précédente est remplie. « Programmer » n'enregistre rien tant qu'une étape manque ou qu'un destinataire sélectionné
// n'a pas d'adresse e-mail. `onProgramme(envoi)` : après l'enregistrement.
// SCRUM-173 : avec `envoi` (stylo de la frise), le panneau « Modifier l'envoi » s'ouvre avec les 4 étapes déjà remplies et
// « Enregistrer » remplace l'envoi (PUT) ; « Annuler » le laisse inchangé.
export function PanneauEnvoi({ session, envoi = null, onFermer, onProgramme }) {
  const [initiale] = useState(() => (envoi ? saisieDepuisEnvoi(envoi) : null))
  const [donnees, setDonnees] = useState(null)
  const [erreurChargement, setErreurChargement] = useState(null)
  const [elements, setElements] = useState(initiale?.elements || [])
  const [ajoutElement, setAjoutElement] = useState(!initiale)
  const [categories, setCategories] = useState(initiale?.categories || [])
  const [destinataires, setDestinataires] = useState(initiale?.destinataires || [])
  const [date, setDate] = useState(initiale?.date || '')
  const [heure, setHeure] = useState(initiale?.heure || HEURE_PAR_DEFAUT)
  const [mode, setMode] = useState(initiale?.mode || '')
  const [erreur, setErreur] = useState(null)
  const [envoiEnCours, setEnvoiEnCours] = useState(false)
  const [choixModeles, setChoixModeles] = useState(false) // SCRUM-171

  useEffect(() => {
    Promise.all([listerModeles(), listerFormulaires('QUESTIONNAIRE'), entreprisesSession(session.id),
      apprenantsSession(session.id), formateursSession(session.id)])
      .then(([m, q, e, a, f]) => {
        const inscrits = inscritsParCategorie({ entreprises: e.entreprises, apprenants: a.apprenants, formateurs: f.formateurs })
        setDonnees({ bibliotheque: elementsBibliotheque(m.modeles, q.formulaires), inscrits })
        setDestinataires((d) => destinatairesActuels(d, inscrits)) // envoi modifié : adresses e-mail à jour
      })
      .catch(setErreurChargement)
  }, [session.id])

  const saisie = { elements, destinataires, date, heure, mode }
  const etapes = etapesVisibles(saisie)
  const verbe = envoi ? 'enregistrer' : 'programmer'
  // Date et heure à venir (heure de Paris), en création comme en modification, quel que soit le mode
  const maintenant = maintenantParis()
  const passee = dateHeurePassee(date, heure, maintenant)
  const sansEmail = messageSansEmail(destinataires.filter((d) => !d.email).map((d) => d.nom), verbe)

  function choisirElement(e) {
    setErreur(null)
    setElements((liste) => [...liste, e])
    setAjoutElement(false)
  }
  // SCRUM-171 : éléments cochés dans « Choisir dans mes modèles », ajoutés à la suite (sans doublon)
  function ajouterElements(nouveaux) {
    setErreur(null)
    setElements((liste) => [...liste, ...nouveaux.filter((n) => !liste.some((e) => cleElement(e) === cleElement(n)))])
    setAjoutElement(false)
    setChoixModeles(false)
  }
  function retirerElement(e) {
    const restants = elements.filter((x) => cleElement(x) !== cleElement(e))
    setElements(restants)
    if (restants.length === 0) setAjoutElement(true)
  }
  function basculerCategorie(valeur) {
    setErreur(null)
    if (categories.includes(valeur)) {
      setCategories(categories.filter((c) => c !== valeur))
      setDestinataires((d) => d.filter((p) => p.categorie !== valeur)) // décocher la case retire ses destinataires
    } else {
      setCategories([...categories, valeur])
    }
  }
  function basculerDestinataire(p) {
    setErreur(null)
    setDestinataires((d) => (d.some((x) => cleDestinataire(x) === cleDestinataire(p))
      ? d.filter((x) => cleDestinataire(x) !== cleDestinataire(p)) : [...d, p]))
  }
  function toutSelectionner(personnes, selectionner) {
    setErreur(null)
    const cles = new Set(personnes.map(cleDestinataire))
    setDestinataires((d) => {
      const autres = d.filter((x) => !cles.has(cleDestinataire(x)))
      return selectionner ? [...autres, ...personnes] : autres
    })
  }

  async function programmer() {
    if (passee) return // le message est déjà affiché sous les champs : rien n'est enregistré
    if (!envoiComplet(saisie)) {
      if (!sansEmail) setErreur(msgIncomplet(verbe))
      return // rien n'est enregistré, quel que soit le mode
    }
    setEnvoiEnCours(true)
    setErreur(null)
    try {
      const corps = corpsEnvoi(saisie)
      onProgramme(await (envoi ? modifierEnvoi(session.id, envoi.id, corps) : programmerEnvoi(session.id, corps)))
    } catch (e) {
      setErreur(e.message)
      setEnvoiEnCours(false)
    }
  }

  return (
    <Modal onFermer={onFermer} classeFond="pa-fond">
      <dialog open className="pa pe-panneau" aria-modal="true" aria-labelledby="pe-titre">
        <div className="pa-tete">
          <div>
            <h2 id="pe-titre">{envoi ? 'Modifier l’envoi' : 'Ajouter un envoi'}</h2>
            <p className="sub">{sousTitreEnvoi(session)}</p>
          </div>
          <button type="button" className="pa-croix ns-croix" aria-label="Fermer" onClick={onFermer}><Icone nom="x" taille={18} /></button>
        </div>
        <div className="pa-corps">
          {!donnees
            ? (erreurChargement ? <ErreurChargement erreur={erreurChargement} /> : <p className="chargement">Chargement…</p>)
            : (
              <>
                <section className="pe-etape" aria-labelledby="pe-quoi">
                  <h3 id="pe-quoi"><span className="pe-num">1</span>Quoi ?</h3>
                  {elements.length > 0 && (
                    <ul className="pe-choisis" aria-label="Documents et questionnaires choisis">
                      {elements.map((e) => (
                        <li key={cleElement(e)}>
                          <span>{e.nom}</span><span className="pe-type">{TYPES_ELEMENT[e.type]}</span>
                          <button type="button" className="pe-retirer" aria-label={`Retirer ${e.nom}`} onClick={() => retirerElement(e)}>
                            <Icone nom="x" taille={14} epaisseur={2.4} />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {ajoutElement
                    ? <RechercheElement elements={donnees.bibliotheque} choisis={elements} onChoisir={choisirElement} />
                    : (
                      <button type="button" className="pe-lien" onClick={() => setAjoutElement(true)}>
                        + Ajouter un autre document ou questionnaire
                      </button>
                    )}
                  <div className="pe-autres">
                    <button type="button" className="btn od-bouton" onClick={() => setChoixModeles(true)}>Choisir dans mes modèles</button>
                    <button type="button" className="btn od-bouton" disabled>Importer un document</button>
                  </div>
                </section>

                {etapes.deux && (
                  <section className="pe-etape" aria-labelledby="pe-qui">
                    <h3 id="pe-qui"><span className="pe-num">2</span>À qui ?</h3>
                    <div className="pe-cases">
                      {CATEGORIES.map((c) => (
                        <label key={c.valeur} className="pe-case">
                          <input type="checkbox" checked={categories.includes(c.valeur)} onChange={() => basculerCategorie(c.valeur)} />
                          {c.libelle}
                          {/* Demande de la BA : nombre d'inscrits de la session pour ce groupe */}
                          {' '}<span className="pe-nombre">{donnees.inscrits[c.valeur].length}</span>
                        </label>
                      ))}
                    </div>
                    {CATEGORIES.filter((c) => categories.includes(c.valeur)).map((c) => (
                      <ListeInscrits key={c.valeur} categorie={c} personnes={donnees.inscrits[c.valeur]} choisis={destinataires}
                                     onBasculer={basculerDestinataire} onToutSelectionner={toutSelectionner} />
                    ))}
                    {sansEmail && <p className="errtxt ns-erreur" role="alert">{sansEmail}</p>}
                  </section>
                )}

                {etapes.trois && (
                  <section className="pe-etape" aria-labelledby="pe-quand">
                    <h3 id="pe-quand"><span className="pe-num">3</span>Quand ?</h3>
                    <div className="pe-suggestions">
                      {suggestionsDates(session).map((s) => (
                        <button type="button" key={s.libelle} className={`pe-suggestion${date === s.date ? ' on' : ''}`}
                                title={dateFr(s.date)} disabled={suggestionPassee(s.date, maintenant)}
                                onClick={() => { setErreur(null); setDate(s.date) }}>
                          {s.libelle}
                        </button>
                      ))}
                    </div>
                    <div className="pe-quand">
                      <label>Date<input type="date" className="inp" required value={date} onChange={(e) => setDate(e.target.value)} /></label>
                      <label>Heure<input type="time" className="inp" required value={heure} onChange={(e) => setHeure(e.target.value)} /></label>
                    </div>
                    {passee && <p className="errtxt ns-erreur" role="alert">{MESSAGE_DATE_PASSEE}</p>}
                  </section>
                )}

                {etapes.quatre && (
                  <fieldset className="pe-etape pe-comment">
                    <legend><span className="pe-num">4</span>Comment ?</legend>
                    {MODES_ENVOI.map((m) => (
                      <label key={m.valeur} className="pe-case">
                        <input type="radio" name="pe-mode" value={m.valeur} checked={mode === m.valeur}
                               onChange={() => { setErreur(null); setMode(m.valeur) }} />
                        {m.libelle}
                      </label>
                    ))}
                  </fieldset>
                )}
                {erreur && <p className="errtxt ns-erreur" role="alert">{erreur}</p>}
              </>
            )}
        </div>
        <div className="pa-pied">
          <button type="button" className="btn btn-line" onClick={onFermer}>Annuler</button>
          <button type="button" className="btn btn-primary" disabled={envoiEnCours || !donnees} onClick={programmer}>
            {envoi ? 'Enregistrer' : 'Programmer'}
          </button>
        </div>
      </dialog>
      {choixModeles && donnees && (
        <FenetreChoixModeles bibliotheque={donnees.bibliotheque} choisis={elements} onAjouter={ajouterElements}
                             onFermer={() => setChoixModeles(false)} />
      )}
    </Modal>
  )
}
