import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BoutonFichier, FichierChoisi } from './ChoixFichier'
import { elementsBibliotheque } from './regleEnvoi'
import { attenteDe, bandeauDocuments, boutonAttente, libelleAttente } from './reglePlanType'
import {
  envoisAvecQuestionnaires, envoisDeDocuments, messageElementsLies, messageRetires, motElements, titreRetirer,
} from './regleQuestionnaires'
import { envoisDeQuiz, sansQuiz } from './regleQuiz'

// SCRUM-284 « Un onglet par type d'envoi » : chaque onglet n'affiche que son type ; envoi mixte existant réduit à sa
// partie ; lignes quiz du plan type (Test de positionnement, Évaluation des acquis) dans l'onglet Quiz
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const CONVOCATION = { type: 'DOCUMENT', reference: 'CONVOCATION', nom: 'Convocation' }
const FICHIER = { type: 'FICHIER', reference: '31', nom: 'Livret.pdf' }
const SATISFACTION = { type: 'QUESTIONNAIRE', reference: '3', nom: 'Satisfaction à chaud' }
const QUIZ = { type: 'QUESTIONNAIRE', reference: '4', nom: 'Quiz Excel', quiz: true }
const envoi = (id, elements, extra = {}) => ({ id, elements, attente: '', code_plan: '', statut: 'PROGRAMME', ...extra })
const ENVOIS = [
  envoi(1, [CONVOCATION, SATISFACTION, QUIZ]), // mixte d'avant la SCRUM-284
  envoi(2, [FICHIER]),
  envoi(3, [], { attente: 'DOCUMENT', code_plan: 'CONVOCATION' }),
  envoi(4, [], { attente: 'QUESTIONNAIRE', code_plan: 'ANALYSE_BESOIN' }),
  envoi(5, [], { attente: 'QUESTIONNAIRE', code_plan: 'POSITIONNEMENT' }),
  envoi(6, [], { annulation_session: true }), // e-mail « Annulation de la session »
]
const resume = (liste) => liste.map((e) => [e.id, e.elements.map((x) => x.nom)])

describe('chaque onglet n’affiche que son type (SCRUM-284)', () => {
  it('Documents : documents et fichiers importés, envois qui attendent un document, e-mail d’annulation', () => {
    expect(resume(envoisDeDocuments(ENVOIS))).toEqual([[1, ['Convocation']], [2, ['Livret.pdf']], [3, []], [6, []]])
    expect(envoisDeDocuments(null)).toEqual([])
  })

  it('Questionnaires : sans les quiz ni les lignes quiz du plan type', () => {
    expect(resume(envoisAvecQuestionnaires(ENVOIS))).toEqual([[1, ['Satisfaction à chaud']], [4, []]])
  })

  it('Quiz : les quiz et les lignes Test de positionnement / Évaluation des acquis', () => {
    expect(resume(envoisDeQuiz(ENVOIS))).toEqual([[1, ['Quiz Excel']], [5, []]])
    expect(sansQuiz(ENVOIS).map((e) => e.id)).toEqual([2, 3, 4, 6])
    expect(envoisDeQuiz(undefined)).toEqual([])
  })

  it('plan type : ce qu’attend chaque envoi, libellés et bandeau par onglet', () => {
    expect([attenteDe(ENVOIS[2]), attenteDe(ENVOIS[3]), attenteDe(ENVOIS[4]), attenteDe({ code: 'EVALUATION', attente: 'QUESTIONNAIRE' })])
      .toEqual(['DOCUMENT', 'QUESTIONNAIRE', 'QUIZ', 'QUIZ'])
    expect([libelleAttente(ENVOIS[2]), libelleAttente(ENVOIS[3]), libelleAttente(ENVOIS[4])])
      .toEqual(['Document à ajouter', 'Questionnaire à choisir', 'Quiz à choisir'])
    expect([boutonAttente('DOCUMENT'), boutonAttente('QUESTIONNAIRE'), boutonAttente('QUIZ')])
      .toEqual(['+ Ajouter le document', '+ Choisir un questionnaire', '+ Choisir un quiz'])
    expect(bandeauDocuments(ENVOIS, 'QUIZ')).toEqual({
      titre: '1 envoi attend son quiz', texte: '· il ne partira pas tant que le quiz n’est pas choisi', premier: ENVOIS[4],
    })
    expect(bandeauDocuments(ENVOIS, 'QUESTIONNAIRE').premier).toBe(ENVOIS[3])
  })

  it('envoi mixte : mots, corbeille et message selon l’onglet', () => {
    expect([motElements([CONVOCATION, FICHIER]), motElements([QUIZ]), motElements([SATISFACTION, QUIZ])])
      .toEqual(['documents', 'quiz', 'questionnaires'])
    expect(titreRetirer([CONVOCATION])).toBe('Retirer les documents de cet envoi ?')
    expect(messageRetires([QUIZ], [CONVOCATION])).toBe('Quiz retirés de l’envoi. Les documents seront envoyés comme prévu.')
    expect(messageElementsLies([QUIZ])).toBe('La date, le mode et les destinataires s’appliquent aussi à ces quiz.')
  })

  it('Bibliothèque : miniatures gardées, documents de la formation et documents importés', () => {
    const elements = elementsBibliotheque(
      [{ type: 'CONVOCATION', nom: 'Convocation', statut: 'ORIGINE', contenu: '<p>c</p>', variables: [] }], [],
      [{ id: 21, origine: 'CREE', nom: 'Support', contenu: '<p>s</p>' }],
      [{ id: 31, nom: 'Livret.pdf', format: 'pdf', date_import: '2026-12-02' }], { intitule: 'Excel avancé' })
    expect(elements.map((e) => [e.type, e.reference, e.contenu, e.dossier, e.importe])).toEqual([
      ['DOCUMENT', 'CONVOCATION', '<p>c</p>', undefined, undefined],
      ['DOCUMENT', 'formation-21', '<p>s</p>', 'Excel avancé', undefined],
      ['FICHIER', '31', undefined, undefined, true],
    ])
  })
})

describe('fichier d’un envoi du plan type (SCRUM-284)', () => {
  const ok = (json) => ({ ok: true, status: 200, json: async () => json })
  const BIBLIOTHEQUE = [
    { type: 'QUESTIONNAIRE', reference: '3', nom: 'Satisfaction à chaud', fourni: true },
    { type: 'QUESTIONNAIRE', reference: '4', nom: 'Quiz Excel', quiz: true },
    { type: 'FICHIER', reference: '31', nom: 'Livret.pdf', format: 'pdf', importe: true },
  ]

  it('ligne quiz : « + Choisir un quiz » ne propose que des quiz', () => {
    const onChoisi = vi.fn()
    render(<BoutonFichier session={{ id: 5 }} attente="QUIZ" nomEnvoi="Test de positionnement" bibliotheque={BIBLIOTHEQUE} onChoisi={onChoisi} />)
    fireEvent.click(screen.getByRole('button', { name: 'Choisir un quiz : Test de positionnement' }))
    const fenetre = screen.getByRole('dialog', { name: 'Choisir un quiz' })
    expect(within(fenetre).queryByText('Satisfaction à chaud')).toBeNull()
    fireEvent.click(within(fenetre).getByRole('radio'))
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Choisir ce quiz' }))
    expect(onChoisi).toHaveBeenCalledWith(BIBLIOTHEQUE[1])
    render(<FichierChoisi element={BIBLIOTHEQUE[1]} onRetirer={() => {}} />)
    expect(screen.getByText('Quiz du centre')).toBeTruthy()
  })

  it('ligne document : un document importé choisi est copié pour l’envoi ; copie refusée : message', async () => {
    const fetchMock = vi.fn(async () => ok({ id: 40, nom: 'Livret.pdf' }))
    vi.stubGlobal('fetch', fetchMock)
    const onChoisi = vi.fn()
    const onErreur = vi.fn()
    render(<BoutonFichier session={{ id: 5 }} attente="DOCUMENT" nomEnvoi="Règlement" bibliotheque={BIBLIOTHEQUE}
                          onChoisi={onChoisi} onErreur={onErreur} />)
    const choisir = () => {
      fireEvent.click(screen.getByRole('button', { name: 'Ajouter le document : Règlement' }))
      fireEvent.click(screen.getByRole('menuitem', { name: 'Choisir dans mes modèles' }))
      const fenetre = screen.getByRole('dialog', { name: 'Choisir dans mes modèles' })
      fireEvent.click(within(fenetre).getByRole('button', { name: /^Ouvrir les documents importés/ }))
      fireEvent.click(within(fenetre).getByRole('checkbox', { name: 'Sélectionner Livret.pdf' }))
      fireEvent.click(within(fenetre).getByRole('button', { name: 'Choisir' }))
    }
    choisir()
    await waitFor(() => expect(onChoisi).toHaveBeenCalledWith({ type: 'FICHIER', reference: '40', nom: 'Livret.pdf' }))
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/sessions\/5\/envois\/fichiers\/31\/copie$/)
    fetchMock.mockImplementationOnce(async () => ({ ok: false, status: 404, json: async () => ({ code: 'ELEMENT_INTROUVABLE', detail: 'Document introuvable' }) }))
    choisir()
    await waitFor(() => expect(onErreur).toHaveBeenCalledWith('Document introuvable'))
  })
})
