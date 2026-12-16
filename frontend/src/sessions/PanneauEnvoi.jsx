import { useEffect, useRef, useState } from 'react'
import ErreurChargement from '../components/ErreurChargement'
import Icone from '../components/Icone'
import Modal, { ConfirmDialog } from '../components/Modal'
import {
  ACCEPT_IMPORT, avertissementContrat, blocageConventionContrat, CATEGORIES, cleDestinataire, cleElement, corpsEnvoi, destinatairesActuels, envoiComplet, etapesVisibles,
  filtrerElements, filtrerInscrits, HEURE_PAR_DEFAUT, inscritsParCategorie, messageSansEmail, MODES_ENVOI,
  dateHeurePassee, maintenantParis, MESSAGE_DATE_PASSEE, saisieDepuisEnvoi, sousTitreEnvoi, suggestionPassee, suggestionsDates,
  messageRefus, refusFichier, TYPES_ELEMENT,
} from './regleEnvoi'
import { estDocument, estQuestionnaire, messageElementsLies } from './regleQuestionnaires'
import { estQuiz } from './regleQuiz'
import { chargerBibliotheque, preparerElements } from './fichierEnvoi'
import { FenetreChoixModeles } from './FenetreChoixModeles'
import {
  apprenantsSession, dateFr, entreprisesSession, formateursSession, importerFichierEnvoi, modifierEnvoi, programmerEnvoi,
} from './serviceApi'

// Demande de la BA : en modification, « enregistrer » au lieu de « programmer »
const msgIncomplet = (verbe) => `Complétez les 4 étapes avant ${verbe === 'enregistrer' ? 'd’enregistrer' : 'de programmer'} l’envoi.`

// Étape 1 : recherche d'un document ou questionnaire de la Bibliothèque. Demande de la BA : la liste ne s'affiche qu'à
// partir d'un caractère tapé (ni à l'ouverture ni au clic dans le champ) et disparaît quand le champ est vidé.
// Complément SCRUM-172 (`textes` = TEXTES_QUESTIONNAIRES) : la liste ne propose que des questionnaires.
// SCRUM-284 : onglet Documents : la liste ne propose que des documents
const TEXTES_DOCUMENTS = {
  recherche: 'Rechercher un document', liste: 'Documents de la Bibliothèque',
  aucun: 'Aucun document ne correspond.', autre: '+ Ajouter un autre document',
}
// SCRUM-278 : « + Ajouter un quiz » (onglet Quiz) : la liste ne propose que des quiz
const TEXTES_QUIZ = {
  recherche: 'Rechercher un quiz', liste: 'Quiz de la Bibliothèque', aucun: 'Aucun quiz ne correspond.', autre: '+ Ajouter un autre quiz',
}
const TEXTES_QUESTIONNAIRES = {
  recherche: 'Rechercher un questionnaire', liste: 'Questionnaires de la Bibliothèque',
  aucun: 'Aucun questionnaire ne correspond.', autre: '+ Ajouter un autre questionnaire',
}

const choisirTextes = (questionnaires, quiz) => {
  if (quiz) return TEXTES_QUIZ
  return questionnaires ? TEXTES_QUESTIONNAIRES : TEXTES_DOCUMENTS
}
// Éléments propres à l'onglet d'où le panneau est ouvert (les autres éléments d'un envoi modifié sont gardés tels quels)
// SCRUM-284 : un nouvel envoi ne contient qu'un seul type, celui de l'onglet (Documents : documents et fichiers importés)
const elementDeLOnglet = (questionnaires, quiz) => {
  if (quiz) return estQuiz
  return questionnaires ? estQuestionnaire : estDocument
}
const typeDeLOnglet = (questionnaires, quiz) => {
  if (quiz) return 'QUIZ'
  return questionnaires ? 'QUESTIONNAIRE' : 'DOCUMENT'
}

// SCRUM-278 : un quiz est étiqueté « Quiz » (recherche et éléments choisis)
const libelleType = (e) => (e.quiz ? 'Quiz' : TYPES_ELEMENT[e.type])

function RechercheElement({ elements, choisis, onChoisir, textes }) {
  const [recherche, setRecherche] = useState('')
  const proposes = filtrerElements(elements, recherche, choisis)
  return (
    <div className="pe-recherche">
      <input type="search" className="inp" placeholder={textes.recherche} autoComplete="off"
             aria-label={textes.recherche} aria-describedby="pe-aide-recherche" value={recherche}
             onChange={(e) => setRecherche(e.target.value)} />
      <p className="pe-aide" id="pe-aide-recherche">La recherche s’effectue dans votre Bibliothèque.</p>
      {recherche.trim() && (
        <ul className="pe-propositions" aria-label={textes.liste}>
          {proposes.map((e) => (
            <li key={cleElement(e)}>
              <button type="button" onClick={() => onChoisir(e)}>
                <span>{e.nom}</span><span className="pe-type">{libelleType(e)}</span>
              </button>
            </li>
          ))}
          {proposes.length === 0 && <li className="ns-vide">{textes.aucun}</li>}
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
// questionnaires de la Bibliothèque ; SCRUM-277 : les quiz aussi, décision BA), à qui (entreprises, apprenants, formateurs de la
// session), quand (suggestions, date, heure 09:00), comment (Automatique / Me le rappeler). Chaque étape s'affiche quand
// la précédente est remplie. « Programmer » n'enregistre rien tant qu'une étape manque ou qu'un destinataire sélectionné
// n'a pas d'adresse e-mail. `onProgramme(envoi)` : après l'enregistrement.
// SCRUM-173 : avec `envoi` (stylo de la frise), le panneau « Modifier l'envoi » s'ouvre avec les 4 étapes déjà remplies et
// « Enregistrer » remplace l'envoi (PUT) ; « Annuler » le laisse inchangé.
// Complément SCRUM-172 : `questionnaires` (« + Ajouter un questionnaire » de l'onglet Questionnaires) : mêmes étapes,
// contrôles et messages ; à l'étape « Quoi », seuls des questionnaires peuvent être ajoutés : la recherche ne propose
// qu'eux, « Choisir dans mes modèles » n'a que l'onglet Questionnaires (demande de la BA) et « Importer un document »
// n'est pas proposé. Modification (stylo de la frise de l'onglet Questionnaires) d'un envoi qui contient aussi des
// documents : seuls ses questionnaires sont affichés et modifiables, ses documents sont gardés tels quels, et le
// panneau le dit en haut (« Cet envoi contient aussi : Convocation. La date, le mode et les destinataires s'appliquent
// aussi à ces documents. », demande de la BA).
// SCRUM-278 : `quiz` (« + Ajouter un quiz » et stylo de l'onglet Quiz) : seuls des quiz sont proposés et modifiables ;
// partout ailleurs, plus aucun quiz n'est proposé (les quiz ne s'envoient que depuis l'onglet Quiz, décision BA).
export function PanneauEnvoi({ session, envoi = null, onFermer, onProgramme, questionnaires = false, quiz = false }) {
  const textes = choisirTextes(questionnaires, quiz)
  // Éléments de l'onglet (modifiables) et éléments proposés (recherche et « Choisir dans mes modèles »)
  const dansOnglet = elementDeLOnglet(questionnaires, quiz)
  const proposables = (liste) => liste.filter(dansOnglet)
  const [initiale] = useState(() => (envoi ? saisieDepuisEnvoi(envoi) : null))
  const [donnees, setDonnees] = useState(null)
  const [erreurChargement, setErreurChargement] = useState(null)
  const [gardes] = useState(() => (initiale?.elements || []).filter((e) => !dansOnglet(e)))
  const [elements, setElements] = useState(() => (initiale?.elements || []).filter(dansOnglet))
  // SCRUM-202 : envoi du plan type encore sans fichier : la recherche de l'étape « Quoi » est ouverte d'emblée
  const [ajoutElement, setAjoutElement] = useState(!initiale || elements.length === 0)
  // SCRUM-278 : un quiz ne s'envoie qu'aux apprenants (décision BA) : ni Entreprises ni Formateurs à l'étape « À qui ? »
  const categoriesProposees = quiz ? CATEGORIES.filter((c) => c.valeur === 'APPRENANT') : CATEGORIES
  const [categories, setCategories] = useState(() => (initiale?.categories || []).filter((v) => categoriesProposees.some((c) => c.valeur === v)))
  const [destinataires, setDestinataires] = useState(() => (initiale?.destinataires || []).filter((d) => categoriesProposees.some((c) => c.valeur === d.categorie)))
  const [date, setDate] = useState(initiale?.date || '')
  const [heure, setHeure] = useState(initiale?.heure || HEURE_PAR_DEFAUT)
  const [mode, setMode] = useState(initiale?.mode || '')
  const [erreur, setErreur] = useState(null)
  const [envoiEnCours, setEnvoiEnCours] = useState(false)
  const [choixModeles, setChoixModeles] = useState(false) // SCRUM-171
  // SCRUM-205 : fichiers de l'ordinateur importés pour cet envoi
  const selecteur = useRef(null)
  const [importEnCours, setImportEnCours] = useState(false)
  const [refus, setRefus] = useState([])
  const [avertissement, setAvertissement] = useState(null) // contrat de formation pour des salariés, à confirmer

  useEffect(() => {
    // RG-M35 : + les documents créés pour la formation de la session ; SCRUM-277 : les quiz ; SCRUM-284 : les documents
    // déjà importés (chargerBibliotheque)
    Promise.all([chargerBibliotheque(session), entreprisesSession(session.id), apprenantsSession(session.id), formateursSession(session.id)])
      .then(([bibliotheque, e, a, f]) => {
        const inscrits = inscritsParCategorie({ entreprises: e.entreprises, apprenants: a.apprenants, formateurs: f.formateurs })
        setDonnees({ bibliotheque, inscrits })
        setDestinataires((d) => destinatairesActuels(d, inscrits)) // envoi modifié : adresses e-mail à jour
      })
      .catch(setErreurChargement)
  }, [session.id, session.formation_id]) // eslint-disable-line react-hooks/exhaustive-deps

  const saisie = { elements, destinataires, date, heure, mode }
  const complete = { ...saisie, elements: [...gardes, ...elements] } // ce qui est enregistré (documents gardés compris)
  const etapes = etapesVisibles(saisie)
  const verbe = envoi ? 'enregistrer' : 'programmer'
  // Date et heure à venir (heure de Paris), en création comme en modification, quel que soit le mode
  const maintenant = maintenantParis()
  const passee = dateHeurePassee(date, heure, maintenant)
  const sansEmail = messageSansEmail(destinataires.filter((d) => !d.email).map((d) => d.nom), verbe)
  // Convention pour les entreprises, contrat de formation pour les particuliers (aussi contrôlé par le serveur)
  const blocage = blocageConventionContrat(complete)

  function choisirElement(e) {
    setErreur(null)
    setElements((liste) => [...liste, e])
    setAjoutElement(false)
  }
  // SCRUM-171 : éléments cochés dans « Choisir dans mes modèles », ajoutés à la suite (sans doublon)
  // SCRUM-205 : chaque fichier choisi est contrôlé (format, 10 Mo), puis envoyé au serveur ; les fichiers refusés sont
  // nommés dans le message, les autres sont importés (décision BA) et s'ajoutent à l'étape 1, « envoyé tel quel »
  async function importer(fichiers) {
    setErreur(null)
    setImportEnCours(true)
    const messages = []
    const importes = []
    for (const f of fichiers) {
      const motif = refusFichier(f)
      if (motif) { messages.push(messageRefus(f.name, motif)); continue }
      try {
        const cree = await importerFichierEnvoi(session.id, f)
        importes.push({ type: 'FICHIER', reference: String(cree.id), nom: cree.nom })
      } catch (e) {
        messages.push(messageRefus(f.name, e.message))
      }
    }
    setRefus(messages)
    if (importes.length) ajouterElements(importes)
    setImportEnCours(false)
  }

  // SCRUM-284 : un document importé choisi dans « Choisir dans mes modèles » est d'abord copié pour cet envoi
  async function ajouterModeles(choisis) {
    setChoixModeles(false)
    try {
      ajouterElements(await preparerElements(session, choisis))
    } catch (e) {
      setErreur(e.message)
    }
  }

  function ajouterElements(nouveaux) {
    setErreur(null)
    setElements((liste) => [...liste, ...proposables(nouveaux).filter((n) => !liste.some((e) => cleElement(e) === cleElement(n)))])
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

  function programmer() {
    if (passee || blocage) return // le message est déjà affiché : rien n'est enregistré
    if (!envoiComplet(saisie)) {
      if (!sansEmail) setErreur(msgIncomplet(verbe))
      return // rien n'est enregistré, quel que soit le mode
    }
    // Contrat pour des salariés : avertissement à confirmer ; « Annuler » revient au panneau, saisie intacte
    const message = avertissementContrat(complete, envoi ? 'Enregistrer' : 'Programmer')
    if (message) setAvertissement(message)
    else enregistrer()
  }

  async function enregistrer() {
    setAvertissement(null)
    setEnvoiEnCours(true)
    setErreur(null)
    try {
      const corps = corpsEnvoi(complete)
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
          {gardes.length > 0 && <p className="pe-aussi" role="note">Cet envoi contient aussi : {gardes.map((e) => e.nom).join(' + ')}. {messageElementsLies(gardes)}</p>}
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
                          <span>{e.nom}</span><span className="pe-type">{libelleType(e)}</span>
                          <button type="button" className="pe-retirer" aria-label={`Retirer ${e.nom}`} onClick={() => retirerElement(e)}>
                            <Icone nom="x" taille={14} epaisseur={2.4} />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {ajoutElement
                    ? <RechercheElement elements={proposables(donnees.bibliotheque).filter((e) => !e.importe)}
                                        choisis={elements} onChoisir={choisirElement} textes={textes} />
                    : (
                      <button type="button" className="pe-lien" onClick={() => setAjoutElement(true)}>
                        {textes.autre}
                      </button>
                    )}
                  <div className="pe-autres">
                    <button type="button" className="btn od-bouton" onClick={() => setChoixModeles(true)}>Choisir dans mes modèles</button>
                    {!questionnaires && !quiz && (
                      <>
                        <button type="button" className="btn od-bouton" disabled={importEnCours} onClick={() => selecteur.current?.click()}>
                          {importEnCours ? 'Import en cours…' : 'Importer un document'}
                        </button>
                        <input ref={selecteur} type="file" multiple accept={ACCEPT_IMPORT} hidden data-testid="pe-fichiers"
                               onChange={(e) => { const liste = [...e.target.files]; e.target.value = ''; if (liste.length) importer(liste) }} />
                      </>
                    )}
                  </div>
                  {refus.length > 0 && (
                    <div className="errtxt ns-erreur pe-refus" role="alert">{refus.map((m) => <p key={m}>{m}</p>)}</div>
                  )}
                </section>

                {etapes.deux && (
                  <section className="pe-etape" aria-labelledby="pe-qui">
                    <h3 id="pe-qui"><span className="pe-num">2</span>À qui ?</h3>
                    <div className="pe-cases">
                      {categoriesProposees.map((c) => (
                        <label key={c.valeur} className="pe-case">
                          <input type="checkbox" checked={categories.includes(c.valeur)} onChange={() => basculerCategorie(c.valeur)} />
                          {c.libelle}
                          {/* Demande de la BA : nombre d'inscrits de la session pour ce groupe */}
                          {' '}<span className="pe-nombre">{donnees.inscrits[c.valeur].length}</span>
                        </label>
                      ))}
                    </div>
                    {categoriesProposees.filter((c) => categories.includes(c.valeur)).map((c) => (
                      <ListeInscrits key={c.valeur} categorie={c} personnes={donnees.inscrits[c.valeur]} choisis={destinataires}
                                     onBasculer={basculerDestinataire} onToutSelectionner={toutSelectionner} />
                    ))}
                    {sansEmail && <p className="errtxt ns-erreur" role="alert">{sansEmail}</p>}
                    {blocage && <p className="errtxt ns-erreur" role="alert">{blocage}</p>}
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
        <FenetreChoixModeles bibliotheque={proposables(donnees.bibliotheque)} choisis={elements} onAjouter={ajouterModeles}
                             type={typeDeLOnglet(questionnaires, quiz)} onFermer={() => setChoixModeles(false)} />
      )}
      {avertissement && (
        <ConfirmDialog titre="Contrat de formation pour un salarié" texte={avertissement} icone="alert"
                       fondIcone="var(--warn-soft)" couleurIcone="var(--warn)" action={envoi ? 'Enregistrer quand même' : 'Programmer quand même'}
                       onAnnuler={() => setAvertissement(null)} onOk={enregistrer} />
      )}
    </Modal>
  )
}
