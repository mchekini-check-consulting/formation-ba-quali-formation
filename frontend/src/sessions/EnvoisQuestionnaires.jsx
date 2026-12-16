import { useCallback, useState } from 'react'
import { ConfirmDialog } from '../components/Modal'
import { FenetreDestinataires } from './FenetreDestinataires'
import { FenetreDocumentEnvoi } from './FenetreDocumentEnvoi'
import { PanneauEnvoi } from './PanneauEnvoi'
import { TableauEnvois } from './TableauEnvois'
import { libelleElements, messageEnvoye, MESSAGE_SUPPRIME, messageModifie, questionEnvoyer } from './regleEnvoi'
import {
  avecDocuments, corpsSansQuestionnaires, envoisAvecQuestionnaires, estQuestionnaire, messageContientAussi, MESSAGE_RETIRES,
  numeroDansEnvoi, questionAnnuler,
} from './regleQuestionnaires'
import { envoisDeQuiz, estQuiz } from './regleQuiz'
import { dateFr, envoyerEnvoi, modifierEnvoi, supprimerEnvoi } from './serviceApi'

// Demande de la BA : tableau « Envois programmés » de l'onglet Questionnaires (affiché comme le tableau XE6 de l'onglet
// Documents, données et règles inchangées), même principe et même affichage que l'onglet
// Documents (SCRUM-177, 173, 176, 174, 207), limitée aux questionnaires : envois qui contiennent au moins un
// questionnaire (aussi ceux programmés depuis l'onglet Documents), chacun réduit à ses questionnaires. Pas encore
// parti : « Envoyer », stylo (« Modifier l'envoi », questionnaires seulement) et corbeille (« Supprimer cet envoi ? » ;
// envoi qui contient aussi des documents : « Retirer les questionnaires de cet envoi ? », les documents restent
// programmés). Envoi parti : compteur et pastille des réponses de chaque questionnaire (TableauEnvois `reponses`), qui
// ouvrent la fenêtre « Destinataires ». Envoi mixte : « Envoyer » cite les documents qui partiront aussi. `envois` : tous les envois de la session ; `onChange(envois)` après chaque action, `onMessage(texte)`.
// SCRUM-278 (`quiz`) : même tableau pour l'onglet Quiz, limité aux envois de quiz (« 2 passés sur 3 ») ; un envoi de quiz
// ne contient que des quiz (décision BA). Envoi mixte d'avant la SCRUM-278 : la corbeille ne retire que ses quiz.
// Ce qui change entre l'onglet Questionnaires et l'onglet Quiz (SCRUM-278)
const MODES = {
  questionnaires: { affiches: envoisAvecQuestionnaires, retenu: estQuestionnaire, reponses: true, avecDocuments },
  quiz: { affiches: envoisDeQuiz, retenu: estQuiz, reponses: 'quiz', avecDocuments: () => false },
}

// Fenêtre « Envoyer maintenant … ? » : éléments de l'onglet, date, et documents qui partiront aussi (onglet Questionnaires)
function texteEnvoyer(envoi, mode) {
  const aussi = mode.avecDocuments(envoi) ? `. ${messageContientAussi(envoi)}` : ''
  return `${libelleElements(envoi.elements.filter(mode.retenu))} · prévu le ${dateFr(envoi.date)} à ${envoi.heure}${aussi}`
}

// Fenêtre « Supprimer cet envoi ? » / « Retirer les … de cet envoi ? » (envoi mixte : seuls les éléments de l'onglet partent)
function fenetreSupprimer(envoi, mode, quiz) {
  const mixte = envoi.elements.some((x) => !mode.retenu(x))
  const quand = `${dateFr(envoi.date)} à ${envoi.heure}`
  if (!mixte) return { titre: questionAnnuler(envoi), action: 'Supprimer', texte: `${libelleElements(envoi.elements)} · ${quand}` }
  return {
    titre: questionAnnuler(envoi, quiz),
    action: 'Retirer',
    texte: `${libelleElements(envoi.elements.filter(mode.retenu))} · les documents (${libelleElements(envoi.elements.filter((x) => !mode.retenu(x)))}) restent programmés le ${quand}`,
  }
}

export function EnvoisQuestionnaires({ session, envois, onChange, onMessage, lectureSeule = false, quiz = false }) {
  const mode = quiz ? MODES.quiz : MODES.questionnaires
  const [enModification, setEnModification] = useState(null)
  const [aSupprimer, setASupprimer] = useState(null)
  const [aEnvoyer, setAEnvoyer] = useState(null)
  const [lecture, setLecture] = useState(null)
  const fermerLecture = useCallback(() => setLecture(null), [])
  const [destinataires, setDestinataires] = useState(null)
  const affiches = mode.affiches(envois)
  const { retenu } = mode // éléments de l'onglet
  const mixte = (e) => e.elements.some((x) => !retenu(x))
  const complet = (e) => envois.find((x) => x.id === e.id) // envoi tel qu'enregistré (documents compris)
  const remplacer = (envoi) => onChange(envois.map((e) => (e.id === envoi.id ? envoi : e)))

  async function supprimer() {
    const envoi = aSupprimer
    setASupprimer(null)
    try {
      if (mixte(envoi)) {
        remplacer(await modifierEnvoi(session.id, envoi.id, corpsSansQuestionnaires(envoi, retenu)))
        onMessage(MESSAGE_RETIRES)
      } else {
        await supprimerEnvoi(session.id, envoi.id)
        onChange(envois.filter((e) => e.id !== envoi.id))
        onMessage(MESSAGE_SUPPRIME)
      }
    } catch (e) {
      onMessage(e.message)
    }
  }

  async function envoyer() {
    const envoi = aEnvoyer
    setAEnvoyer(null)
    try {
      const parti = await envoyerEnvoi(session.id, envoi.id)
      remplacer(parti)
      onMessage(messageEnvoye(parti))
    } catch (e) {
      onMessage(e.message)
    }
  }

  if (affiches.length === 0) return null
  return (
    <>
      <TableauEnvois envois={affiches} session={session} reponses={mode.reponses} titre="oq-titre" onRemplacer={remplacer} onMessage={onMessage}
                   lectureSeule={lectureSeule}
                   onModifier={(e) => { onMessage(null); setEnModification(complet(e)) }}
                   onSupprimer={(e) => { onMessage(null); setASupprimer(complet(e)) }}
                   onOuvrir={(e, numero) => setLecture({ envoi: complet(e), numero: numeroDansEnvoi(complet(e), numero, retenu) })}
                   onEnvoyer={(e) => { onMessage(null); setAEnvoyer(complet(e)) }}
                   onDestinataires={(e, categorie) => setDestinataires({ envoi: complet(e), categorie })} />
      {enModification && (
        <PanneauEnvoi session={session} envoi={enModification} questionnaires={!quiz} quiz={quiz} onFermer={() => setEnModification(null)}
                      onProgramme={(modifie) => {
                        setEnModification(null)
                        onMessage(messageModifie({ ...modifie, elements: modifie.elements.filter(retenu) }))
                        remplacer(modifie)
                      }} />
      )}
      {destinataires && (
        <FenetreDestinataires sessionId={session.id} envoi={destinataires.envoi} categorie={destinataires.categorie}
                              onFermer={() => setDestinataires(null)} onModifie={remplacer} lectureSeule={lectureSeule} />
      )}
      {lecture && <FenetreDocumentEnvoi sessionId={session.id} envoi={lecture.envoi} numero={lecture.numero} onFermer={fermerLecture} />}
      {aEnvoyer && (
        <ConfirmDialog titre={questionEnvoyer(aEnvoyer)} action="Envoyer" icone="check"
          fondIcone="var(--brand-soft)" couleurIcone="var(--brand)" texte={texteEnvoyer(aEnvoyer, mode)}
          onAnnuler={() => setAEnvoyer(null)} onOk={envoyer} />
      )}
      {aSupprimer && (
        <ConfirmDialog {...fenetreSupprimer(aSupprimer, mode, quiz)} danger icone="trash"
          fondIcone="var(--danger-soft)" couleurIcone="var(--danger)"
          onAnnuler={() => setASupprimer(null)} onOk={supprimer} />
      )}
    </>
  )
}
