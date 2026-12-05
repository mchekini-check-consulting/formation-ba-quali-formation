import { useEffect, useState } from 'react'
import ErreurChargement from '../components/ErreurChargement'
import Icone from '../components/Icone'
import { Modal } from '../components/Modal'
import { QuestionnaireEnLecture } from '../reponses/RepondreQuestionnaire'
import '../reponses/reponses.css'
import { ChoixPeriode } from './ChoixPeriode'
import {
  choixDesFiltres, compteur, CRITERES_VIDES, filtreActif, filtrerLignes, nombreFiltres, REPONDU, STATUTS, texteRecu,
} from './regleQuestionnaires'
import { EffacerFiltres } from './RechercheSessions'
import { questionnairesSession, reponseQuestionnaireSession } from './serviceApi'

// SCRUM-172 (pas de maquette : style des onglets de la fiche et des filtres de la page Sessions, décision BA) : onglet
// Questionnaires de la fiche session, en lecture seule. Une ligne par questionnaire reçu par une personne (décision BA :
// ni les envois programmés ni les échecs) ; compteur « 2 réponses sur 3 » ; recherche par nom et filtres combinables
// (bouton « Filtrer ») ; une ligne « Répondu » ouvre le questionnaire tel que vu, avec ses réponses (non modifiables) ;
// une ligne « En attente » n'est pas cliquable.

function Liste({ id, libelle, tous, valeur, choix, onChanger }) {
  return (
    <span className="sr-filtre"><span aria-hidden="true">{libelle}</span>
      <select className="app-inp" aria-label={`Filtrer par ${libelle.toLowerCase()}`} value={valeur} onChange={(e) => onChanger(id, e.target.value)}>
        <option value="" label={tous} />
        {choix.map((c) => <option key={c.id} value={c.id} label={c.nom} />)}
      </select>
    </span>
  )
}

function Filtres({ criteres, choix, onChanger }) {
  const [ouvert, setOuvert] = useState(false)
  const appliques = nombreFiltres(criteres)
  const changer = (cle, valeur) => onChanger({ ...criteres, [cle]: valeur })
  return (
    <div className="sr-zone oq-zone">
      <div className="sr-barre">
        <span className="sr-recherche">
          <Icone nom="search" taille={16} />
          <input type="search" className="app-inp app-recherche" aria-label="Rechercher par nom" placeholder="Rechercher par nom"
                 value={criteres.recherche} autoComplete="off" onChange={(e) => changer('recherche', e.target.value)} />
        </span>
        <div className="sr-actions">
          {filtreActif(criteres) && <EffacerFiltres onEffacer={() => onChanger(CRITERES_VIDES)} />}
          <button type="button" className={`btn btn-line sr-filtrer${ouvert ? ' ouvert' : ''}`} aria-expanded={ouvert}
                  aria-controls="oq-filtres" onClick={() => setOuvert(!ouvert)}>
            <Icone nom="filtre" taille={16} />Filtrer
            {appliques > 0 && <span className="sr-nombre" aria-label={`${appliques} filtre${appliques > 1 ? 's' : ''} appliqué${appliques > 1 ? 's' : ''}`}>{appliques}</span>}
          </button>
        </div>
      </div>
      <div className="sr-filtres" id="oq-filtres" hidden={!ouvert}>
        <Liste id="questionnaire" libelle="Questionnaire" tous="Tous" valeur={criteres.questionnaire}
               choix={choix.questionnaires.map((q) => ({ id: q, nom: q }))} onChanger={changer} />
        <Liste id="apprenant" libelle="Apprenant" tous="Tous" valeur={criteres.apprenant} choix={choix.apprenants} onChanger={changer} />
        <Liste id="formateur" libelle="Formateur" tous="Tous" valeur={criteres.formateur} choix={choix.formateurs} onChanger={changer} />
        <Liste id="entreprise" libelle="Entreprise" tous="Toutes" valeur={criteres.entreprise} choix={choix.entreprises} onChanger={changer} />
        <ChoixPeriode libelle="Date de réception" du={criteres.du} au={criteres.au}
                      onChoisir={(periode) => onChanger({ ...criteres, ...periode })} />
        <Liste id="statut" libelle="Statut" tous="Tous" valeur={criteres.statut}
               choix={STATUTS.map(([id, nom]) => ({ id, nom }))} onChanger={changer} />
      </div>
    </div>
  )
}

function Ligne({ ligne, onOuvrir }) {
  const repondu = ligne.statut === REPONDU
  const contenu = (
    <>
      <span className="oq-texte">
        <b>{ligne.questionnaire}</b> · {ligne.nom}{repondu && <> · {texteRecu(ligne.recu)}</>}
      </span>
      <span className={`app-pastille ${repondu ? 'app-pastille-verte' : 'oq-attente'}`}>{repondu ? 'Répondu' : 'En attente'}</span>
    </>
  )
  return (
    <li className="oq-ligne">
      {repondu
        ? <button type="button" className="oq-bouton" onClick={() => onOuvrir(ligne)}>{contenu}</button>
        : <div className="oq-bouton oq-inactif">{contenu}</div>}
    </li>
  )
}

// Fenêtre de lecture : questionnaire tel que le destinataire l'a vu, avec ses réponses
function FenetreReponse({ sessionId, ligne, onFermer }) {
  const [donnees, setDonnees] = useState(null)
  const [erreur, setErreur] = useState(null)
  useEffect(() => {
    let actif = true
    reponseQuestionnaireSession(sessionId, ligne.reponse)
      .then((d) => { if (actif) setDonnees(d) }).catch((e) => { if (actif) setErreur(e) })
    return () => { actif = false }
  }, [sessionId, ligne.reponse])
  let contenu = <p className="chargement">Chargement du questionnaire…</p>
  if (erreur) contenu = <ErreurChargement erreur={erreur} />
  else if (donnees) contenu = <QuestionnaireEnLecture donnees={donnees} />
  return (
    <Modal onFermer={onFermer}>
      <dialog open className="mod-fenetre fd-fenetre oq-fenetre" aria-modal="true" aria-labelledby="oq-fenetre-titre">
        <header className="mod-fenetre-tete">
          <div>
            <h2 id="oq-fenetre-titre">{ligne.questionnaire}</h2>
            <p className="sub">{ligne.nom} · {texteRecu(ligne.recu)} · lecture seule</p>
          </div>
          <button type="button" className="pa-croix ns-croix" aria-label="Fermer" onClick={onFermer}><Icone nom="x" taille={18} /></button>
        </header>
        <div className="mod-fenetre-doc">{contenu}</div>
      </dialog>
    </Modal>
  )
}

export function OngletQuestionnaires({ session }) {
  const [donnees, setDonnees] = useState(null)
  const [erreurChargement, setErreurChargement] = useState(null)
  const [criteres, setCriteres] = useState(CRITERES_VIDES)
  const [ouverte, setOuverte] = useState(null)

  useEffect(() => {
    questionnairesSession(session.id).then(setDonnees).catch(setErreurChargement)
  }, [session.id])

  if (!donnees) {
    return (
      <div className="card fs-vide">
        {erreurChargement ? <ErreurChargement erreur={erreurChargement} /> : <p className="chargement">Chargement des questionnaires…</p>}
      </div>
    )
  }
  const lignes = filtrerLignes(donnees.lignes, criteres)
  return (
    <section className="card oa-carte" aria-labelledby="oq-titre">
      <div className="oa-tete">
        <h2 id="oq-titre">Questionnaires</h2>
        {donnees.total > 0 && <p className="oq-compteur" role="status">{compteur(donnees)}</p>}
      </div>
      {donnees.total === 0
        ? <p className="oq-vide">Aucun questionnaire envoyé pour cette session.</p>
        : (
          <>
            <Filtres criteres={criteres} choix={choixDesFiltres(donnees.lignes)} onChanger={setCriteres} />
            {lignes.length === 0
              ? <p className="oq-vide">Aucun questionnaire ne correspond à votre recherche.</p>
              : (
                <ul className="oq-liste" aria-label="Questionnaires envoyés">
                  {lignes.map((l) => <Ligne key={l.id} ligne={l} onOuvrir={setOuverte} />)}
                </ul>
              )}
          </>
        )}
      {ouverte && <FenetreReponse sessionId={session.id} ligne={ouverte} onFermer={() => setOuverte(null)} />}
    </section>
  )
}
