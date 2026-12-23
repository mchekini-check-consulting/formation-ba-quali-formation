import Icone from '../components/Icone'
import { BoutonFichier } from './ChoixFichier'
import { useAjoutElement } from './ajoutElement'
import { ActionsEnvoi, CarteEnvoi } from './FriseEnvois'
import { importerUnFichier } from './fichierEnvoi'
import {
  aEnvoyer, groupesDestinataires, heureFr, idLigneEnvoi, libelleModeTableau, maintenantParis, nombreEnvois, partiesFrise, pastilleEnvoi,
} from './regleEnvoi'
import { aussiEnvoye } from './regleArrivee'
import { attenteDe, categoriesVides, conseilleeDepassee, enAttente, estBloque } from './reglePlanType'
import { compteur, pastilleReponses } from './regleQuestionnaires'
import { compteurQuiz, pastilleQuiz } from './regleQuiz'
import { dateFr } from './serviceApi'

// État d'une ligne : envoi parti ou annulé (ni ajout ni action), « Document à ajouter », bloqué, pastille et petits
// textes gris sous les destinataires (motif de blocage ou d'échec, date conseillée dépassée, « Aussi envoyé à … »)
function etatLigne(e, maintenant, lectureSeule) {
  const fini = ['ANNULE', 'ENVOYE'].includes(e.statut)
  const incomplet = enAttente(e) && !fini
  const bloque = estBloque(e) && !fini
  const aEnvoyerMaintenant = !lectureSeule && aEnvoyer(e, maintenant)
  const notes = [bloque && e.motif_blocage, e.statut === 'NON_ENVOYE' && e.motif_non_envoi, conseilleeDepassee(e), ...aussiEnvoye(e)]
  return {
    fini, incomplet, bloque,
    pastille: pastilleEnvoi(e, { incomplet, bloque, aEnvoyerMaintenant }),
    notes: notes.filter(Boolean),
  }
}


// Onglet Questionnaires (`reponses`), envoi parti : chaque questionnaire avec son compteur « 2 réponses sur 3 » et sa
// pastille (« 1 en attente » / « Toutes les réponses reçues ») ; compteur et pastille ouvrent les destinataires.
// SCRUM-278, onglet Quiz (`quiz`) : « 2 passés sur 3 », « 1 en attente » / « Tous les quiz passés »
function Reponses({ envoi, quiz, onOuvrir, onDestinataires }) {
  return (
    <ul className="te-reponses" aria-label="Réponses aux questionnaires">
      {envoi.elements.map((el, i) => {
        const pastille = quiz ? pastilleQuiz(el) : pastilleReponses(el)
        return (
          <li key={`${el.type}-${el.reference}`}>
            <button type="button" className="te-document" onClick={() => onOuvrir(envoi, i + 1)}>{el.nom}</button>
            {el.attendus > 0 && (
              <span className="te-compteur">
                <button type="button" className="te-groupe" onClick={() => onDestinataires(envoi, null)}>{quiz ? compteurQuiz(el) : compteur(el)}</button>
                <button type="button" className={`app-pastille te-pastille ${pastille.classe}`} onClick={() => onDestinataires(envoi, null)}>
                  {pastille.texte}
                </button>
              </span>
            )}
          </li>
        )
      })}
    </ul>
  )
}

// Colonne « Documents » : noms cliquables reliés par « + » (SCRUM-207) ; « Document à ajouter » : nom de l'envoi et
// « + Ajouter le document » (SCRUM-202) ; envoi sans élément : son nom ; envoi annulé (SCRUM-32) : nom barré
function Documents({ envoi, incomplet, reponses, session, onOuvrir, onDestinataires, onMessage, onChoisi }) {
  if (reponses && envoi.statut === 'ENVOYE') {
    return <Reponses envoi={envoi} quiz={reponses === 'quiz'} onOuvrir={onOuvrir} onDestinataires={onDestinataires} />
  }
  if (incomplet) {
    return (
      <span className="te-noms">
        <span className="te-nom">{envoi.nom_plan}</span>
        <BoutonFichier session={session} attente={attenteDe(envoi)} nomEnvoi={envoi.nom_plan} codePlan={envoi.code_plan} onErreur={onMessage} onChoisi={onChoisi}
                       classe="te-ajouter" />
      </span>
    )
  }
  const barre = envoi.statut === 'ANNULE' ? ' te-barre' : ''
  if (envoi.elements.length === 0) return <span className={`te-noms${barre}`}><span className="te-nom">{envoi.nom_plan || 'Envoi'}</span></span>
  return (
    <span className={`te-noms${barre}`}>
      {envoi.elements.map((el, i) => (
        <span key={`${el.type}-${el.reference}`}>
          {i > 0 && <span className="te-plus"> + </span>}
          <button type="button" className="te-document" onClick={() => onOuvrir(envoi, i + 1)}>{el.nom}</button>
        </span>
      ))}
    </span>
  )
}

// Colonne « État » : pastille grise ; point orange si l'envoi demande une action ; envoi parti : « Envoyé » et un ⓘ dont
// l'infobulle (date et heure réelles de départ) n'apparaît qu'au survol ou au focus ; « Envoyé · 1 échec » : ouvre les
// destinataires (SCRUM-208)
function Pastille({ envoi, pastille, onDestinataires }) {
  const classe = `te-etat${pastille.action ? ' te-action' : ''}`
  if (pastille.echecs) {
    return <button type="button" className={`${classe} te-etat-lien`} aria-haspopup="dialog" onClick={() => onDestinataires(envoi, null)}>{pastille.texte}</button>
  }
  if (!pastille.info) return <span className={classe}>{pastille.texte}</span>
  return (
    <span className={`${classe} te-etat-info`}>
      {pastille.texte}
      <button type="button" className="te-info" aria-label={pastille.info}><Icone nom="info" taille={14} /></button>
      <span className="te-bulle" role="tooltip">{pastille.info}</span>
    </span>
  )
}

// Maquette XE6 : envois de l'onglet Documents en tableau épuré (DOCUMENTS · DESTINATAIRES · MODE · DATE · ÉTAT), en trois

// Colonne « Destinataires » : groupes cliquables (SCRUM-174) ; envoi bloqué sans destinataire : « Particuliers (0) »
function Destinataires({ envoi, bloque, notes, onDestinataires }) {
  return (
    <div className="te-dest">
      <span>
        {bloque && envoi.destinataires.length === 0 && <span className="te-gris">{categoriesVides(envoi)}</span>}
        {groupesDestinataires(envoi.destinataires).map((g, i) => (
          <span key={g.valeur}>
            {i > 0 && <span className="te-virgule">, </span>}
            <button type="button" className="te-groupe" onClick={() => onDestinataires(envoi, g.valeur)}>{g.libelle}</button>
          </span>
        ))}
      </span>
      {notes.map((texte) => <span key={texte} className="te-note">{texte}</span>)}
    </div>
  )
}

const ICONES = { true: 'questionnaire', quiz: 'quiz' }
const COLONNES = { true: 'Questionnaires', quiz: 'Quiz' }

// Une ligne du tableau. SCRUM-202 : « Document à ajouter » : un fichier glissé sur la ligne est ajouté (\`choisi\`).
function LigneEnvoi({ envoi: e, cle, reponses, session, maintenant, lectureSeule, choisi, actions }) {
  const { fini, incomplet, bloque, pastille, notes } = etatLigne(e, maintenant, lectureSeule)
  const ajouter = (element) => choisi(e, element)
  return (
    <CarteEnvoi id={idLigneEnvoi(e)} className={`te-ligne${bloque ? ' te-attenuee' : ''}`} depot={incomplet && e.attente === 'DOCUMENT'}
                nom={e.nom_plan}
                onFichier={(fichier) => importerUnFichier(session, fichier).then(ajouter, (err) => actions.onMessage(err.message))}>
      <div className="te-docs">
        <span className={`te-vignette te-vignette-${cle}`} aria-hidden="true"><Icone nom={ICONES[reponses] || 'doc'} taille={16} /></span>
        <Documents envoi={e} incomplet={incomplet} reponses={reponses} session={session} onOuvrir={actions.onOuvrir}
                   onDestinataires={actions.onDestinataires} onMessage={actions.onMessage} onChoisi={ajouter} />
      </div>
      <Destinataires envoi={e} bloque={bloque} notes={notes} onDestinataires={actions.onDestinataires} />
      <div className="te-mode">{libelleModeTableau(e.mode)}</div>
      <div className="te-date"><span className="te-jour">{dateFr(e.date)}</span> <span className="te-heure">à {heureFr(e.heure)}</span></div>
      <div className="te-statut"><Pastille envoi={e} pastille={pastille} onDestinataires={actions.onDestinataires} /></div>
      <div className="te-actions">
        {!fini && !lectureSeule && <ActionsEnvoi envoi={e} envoyable={!incomplet && !bloque} variante="tableau" {...actions} />}
      </div>
    </CarteEnvoi>
  )
}

// Une partie (avant, pendant, après la formation), avec son nombre d'envois ; vide : « Aucun envoi prévu. »
function PartieEnvois({ partie, ...ligne }) {
  const id = `te-${partie.cle}`
  return (
    <section className="te-partie" aria-labelledby={id}>
      <div className="te-partie-tete">
        <h3 id={id} className="te-titre">
          <span className={`te-titre-${partie.cle}`}>{partie.titre.split(' · ')[0]}</span>
          {partie.periode && <>{' '}<span className="te-periode">· {partie.periode}</span></>}
        </h3>
        <span className="te-compte">{nombreEnvois(partie.envois.length)}</span>
      </div>
      {partie.envois.length === 0 ? <p className="te-aucun">Aucun envoi prévu.</p> : (
        <ul className="te-lignes" aria-labelledby={id}>
          {partie.envois.map((e) => <LigneEnvoi key={e.id} envoi={e} cle={partie.cle} {...ligne} />)}
        </ul>
      )}
    </section>
  )
}

// Maquette XE6 : envois de l'onglet Documents en tableau épuré (DOCUMENTS · DESTINATAIRES · MODE · DATE · ÉTAT), en trois
// parties toujours affichées (avant, pendant, après la formation), triées par date (SCRUM-177). Pas de délai (décision
// produit). Les clics ouvrent les mêmes fenêtres que la frise (SCRUM-170 à 176, 202, 207, 208). `lectureSeule`
// (SCRUM-32, session annulée) : aucune action. Onglet Questionnaires : `reponses` (réponses des envois partis), colonne
// « Questionnaires » ; onglet Quiz (SCRUM-278) : `reponses` = 'quiz', colonne « Quiz » ; `titre` : id du titre (caché) qui nomme le tableau.
export function TableauEnvois({ envois, session, onModifier, onSupprimer, onOuvrir, onEnvoyer, onDestinataires, reponses = false,
  titre = 'od-titre', onRemplacer = () => {}, onMessage = () => {}, lectureSeule = false }) {
  const maintenant = maintenantParis()
  const { choisi, fenetreDate } = useAjoutElement(session, maintenant, onRemplacer, onMessage)
  const actions = { onModifier, onSupprimer, onOuvrir, onEnvoyer, onDestinataires, onMessage }
  return (
    <section className={`te-tableau${reponses ? ' te-questionnaires' : ''}`} aria-labelledby={titre}>
      <div className="te-colonnes" aria-hidden="true">
        <span>{COLONNES[reponses] || 'Documents'}</span><span>Destinataires</span><span>Mode</span><span>Date</span><span>État</span><span />
      </div>
      {partiesFrise(envois, session).map((partie) => (
        <PartieEnvois key={partie.cle} partie={partie} reponses={reponses} session={session} maintenant={maintenant} lectureSeule={lectureSeule}
                      choisi={choisi} actions={actions} />
      ))}
      {fenetreDate}
    </section>
  )
}
