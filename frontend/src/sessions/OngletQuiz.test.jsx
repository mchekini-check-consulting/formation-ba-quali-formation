import { readFileSync } from 'node:fs'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { corpsSansQuestionnaires, envoisAvecQuestionnaires, numeroDansEnvoi, questionAnnuler } from './regleQuestionnaires'
import { compteurQuiz, contientQuiz, envoisDeQuiz, estQuiz, etatQuiz, pastilleQuiz, sansQuiz } from './regleQuiz'

// SCRUM-278 « Consulter les résultats des quiz d'une session » : onglet Quiz (backend simulé)
const EXCEL = {
  id: 5, formation_intitule: 'Excel avancé', date_debut: '2026-12-03', date_fin: '2026-12-05', modalite: 'PRESENTIEL',
  lieu: 'Lyon', nombre_places: 8, formateurs: [], entreprises: [],
  nombre_apprenants: 3, nombre_formateurs: 0, nombre_entreprises: 0, nombre_jours: 3,
}
const SOPHIE = { categorie: 'APPRENANT', id: 11, nom: 'Sophie Leroy', email: 'sophie@exemple.fr' }
const QUIZ = { type: 'QUESTIONNAIRE', reference: '12', nom: 'Quiz Excel', quiz: true }
const PARTI = {
  id: 1, date: '2026-12-02', heure: '09:00', mode: 'AUTOMATIQUE', statut: 'ENVOYE', destinataires: [SOPHIE],
  depart: { date: '2026-12-02', heure: '09:00' }, echecs: 0, elements: [{ ...QUIZ, reponses: 2, attendus: 3 }],
}
const PROGRAMME = { ...PARTI, id: 2, date: '2026-12-08', statut: 'PROGRAMME', depart: null, elements: [{ ...QUIZ, reference: '13', nom: 'Quiz final' }] }
const SATISFACTION = { ...PROGRAMME, id: 3, elements: [{ type: 'QUESTIONNAIRE', reference: 'origine-SAT', nom: 'Satisfaction à chaud', quiz: false }] }
const DOCUMENT = { ...PROGRAMME, id: 4, elements: [{ type: 'DOCUMENT', reference: 'CONVOCATION', nom: 'Convocation' }] }
const RESULTAT = { score: 14, total: 20, pourcentage: 70, palier: 'ACQUIS', palier_libelle: 'Acquis' }
const LIGNES = [
  { id: 21, categorie: 'APPRENANT', nom: 'Sophie Leroy', etat: 'ENVOYE', email: 'sophie@exemple.fr', envoye: { date: '2026-12-02', heure: '09:00' },
    motif: '', documents: [], questionnaires: [{ nom: 'Quiz Excel', reponse: 90, repondu: { date: '2026-12-05', heure: '17:42' }, quiz: true, resultat: RESULTAT }] },
  { id: 22, categorie: 'APPRENANT', nom: 'Paul Durand', etat: 'ENVOYE', email: 'paul@exemple.fr', envoye: { date: '2026-12-02', heure: '09:00' },
    motif: '', documents: [], questionnaires: [{ nom: 'Quiz Excel', reponse: null, repondu: null, quiz: true, resultat: null }] },
]
const COPIE = {
  nom: 'Quiz Excel', destinataire: 'Sophie Leroy', recu: { date: '2026-12-05', heure: '17:42' }, reponses: { '0-0': 0 },
  questionnaire: { nom: 'Quiz Excel', introduction: '', sections: [] },
  resultat: { ...RESULTAT, correction: {
    questionnaire: { sections: [{ titre: 'Bases', questions: [{ texte: 'Capitale ?', type: 'choix_unique_note', options: ['Lyon', 'Paris'], bonnes_reponses: [1] }] }] },
    reponses: { '0-0': 0 }, points: { '0-0': { obtenus: 0, sur: 2 } } } },
}
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-06T10:00:00+01:00') }) })
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers() })

async function ouvrirOnglet(envois = [PARTI, PROGRAMME, SATISFACTION, DOCUMENT]) {
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/sessions/5/')) return ok(EXCEL)
    if (url.endsWith('/organisme/emails/etat/')) return ok({ adresse_renseignee: true, gestionnaire: true })
    if (url.endsWith('/sessions/5/envois/1/destinataires/')) return ok({ envoi: { id: 1, statut: 'ENVOYE' }, destinataires: LIGNES })
    if (url.endsWith('/sessions/5/questionnaires/90/')) return ok(COPIE)
    if (url.endsWith('/sessions/5/envois/')) return ok({ envois })
    if (url.endsWith('/modeles/')) return ok({ modeles: [{ type: 'CONVOCATION', nom: 'Convocation' }] })
    if (url.includes('/formulaires/?type=QUESTIONNAIRE')) return ok({ formulaires: [{ id: 'origine-SAT', type: 'QUESTIONNAIRE', nom: 'Satisfaction à chaud' }] })
    if (url.includes('/formulaires/?type=QUIZ')) return ok({ formulaires: [{ id: 12, type: 'QUIZ', nom: 'Quiz Excel' }] })
    if (url.endsWith('/sessions/5/apprenants/')) return ok({ apprenants: [{ id: 11, prenom: 'Sophie', nom: 'Leroy', email: 'sophie@exemple.fr' }] })
    if (url.endsWith('/sessions/5/entreprises/')) return ok({ entreprises: [] })
    if (url.endsWith('/sessions/5/formateurs/')) return ok({ formateurs: [] })
    return ok([])
  }))
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/sessions/5'] })} />)
  fireEvent.click(await screen.findByRole('tab', { name: 'Quiz' }))
  return screen.findByRole('region', { name: 'Quiz de la session' })
}

describe('Onglet Quiz de la fiche session (SCRUM-278)', () => {
  it('CA1 / CA4 : seuls les envois de quiz, « 2 passés sur 3 » et « 1 en attente »', async () => {
    await ouvrirOnglet()
    const frise = await screen.findByRole('region', { name: /Envois programmés/ })
    expect(screen.getByRole('heading', { name: 'Envois programmés · 2 envois' })).toBeTruthy()
    expect(within(frise).getByRole('button', { name: '2 passés sur 3' })).toBeTruthy()
    expect(within(frise).getByRole('button', { name: '1 en attente' })).toBeTruthy()
    expect(within(frise).queryByText('Satisfaction à chaud')).toBeNull()
    expect(within(frise).queryByText('Convocation')).toBeNull()
    expect(screen.getByRole('button', { name: '+ Ajouter un quiz' })).toBeTruthy()
  })

  it('sans envoi de quiz : « Aucun quiz envoyé ni programmé pour cette session. »', async () => {
    await ouvrirOnglet([SATISFACTION])
    expect(await screen.findByText('Aucun quiz envoyé ni programmé pour cette session.')).toBeTruthy()
  })

  it('CA2 / CA3 : la fenêtre Destinataires donne score et palier ; « En attente » n’est pas cliquable ; copie corrigée', async () => {
    await ouvrirOnglet()
    fireEvent.click(await screen.findByRole('button', { name: '2 passés sur 3' }))
    const passe = await screen.findByRole('button', { name: 'Passé le 05/12/2026 à 17 h 42 · 14 / 20 · 70 %' })
    expect(screen.getByText('Acquis')).toBeTruthy()
    expect(screen.getByText('En attente').tagName).toBe('SPAN')
    fireEvent.click(passe)
    expect(await screen.findByText('Score :', { exact: false })).toBeTruthy()
    const correction = screen.getByRole('region', { name: 'Correction' })
    expect(within(correction).getByText(/réponse de l’apprenant/)).toBeTruthy()
    expect(within(correction).getByText(/bonne réponse/)).toBeTruthy()
    expect(screen.queryByRole('textbox')).toBeNull() // lecture seule
  })

  it('« + Ajouter un quiz » ne propose que des quiz, sans import de document', async () => {
    await ouvrirOnglet()
    fireEvent.click(await screen.findByRole('button', { name: '+ Ajouter un quiz' }))
    const champ = await screen.findByRole('searchbox', { name: 'Rechercher un quiz' })
    fireEvent.change(champ, { target: { value: 'excel' } })
    const liste = await screen.findByRole('list', { name: 'Quiz de la Bibliothèque' })
    expect(within(liste).getAllByRole('button').map((b) => b.textContent)).toEqual(['Quiz ExcelQuiz'])
    expect(screen.queryByRole('button', { name: 'Importer un document' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Choisir dans mes modèles' }))
    const fenetre = await screen.findByRole('dialog', { name: 'Choisir dans mes modèles' })
    // SCRUM-284 (maquette 284_5) : directement « Mes modèles › Quiz », sans autre rubrique
    expect(within(fenetre).getByText('Quiz', { selector: '[aria-current="page"]' })).toBeTruthy()
    expect(within(fenetre).getAllByRole('checkbox')).toHaveLength(1)
    expect(within(fenetre).queryByRole('button', { name: /^Documents types/ })).toBeNull()
  })

  it('le quiz choisi est étiqueté « Quiz » ; « À qui ? » ne propose que les apprenants', async () => {
    await ouvrirOnglet()
    fireEvent.click(await screen.findByRole('button', { name: '+ Ajouter un quiz' }))
    fireEvent.change(await screen.findByRole('searchbox', { name: 'Rechercher un quiz' }), { target: { value: 'excel' } })
    fireEvent.click(within(screen.getByRole('list', { name: 'Quiz de la Bibliothèque' })).getByRole('button'))
    const choisis = screen.getByRole('list', { name: 'Documents et questionnaires choisis' })
    expect(within(choisis).getByText('Quiz')).toBeTruthy()
    expect(within(choisis).queryByText('Questionnaire')).toBeNull()
    const qui = screen.getByRole('region', { name: /À qui/ })
    expect(within(qui).getAllByRole('checkbox').map((c) => c.closest('label').textContent)).toEqual(['Apprenants 1'])
  })
})

describe('Règles de l’onglet Quiz (SCRUM-278)', () => {
  const quiz = { type: 'QUESTIONNAIRE', reference: '12', nom: 'Quiz', quiz: true }
  const questionnaire = { type: 'QUESTIONNAIRE', reference: '1', nom: 'Avis' }
  const document = { type: 'DOCUMENT', reference: 'CONVOCATION', nom: 'Convocation' }
  const envoi = (...elements) => ({ ...PROGRAMME, elements })

  it('un envoi de quiz n’apparaît que dans l’onglet Quiz', () => {
    const envois = [envoi(quiz, document), envoi(questionnaire), envoi(document)]
    expect([estQuiz(quiz), estQuiz(questionnaire), contientQuiz(envois[0])]).toEqual([true, false, true])
    expect(envoisDeQuiz(envois).map((e) => e.elements)).toEqual([[quiz]])
    expect(sansQuiz(envois)).toHaveLength(2)
    expect(envoisAvecQuestionnaires(envois).map((e) => e.elements)).toEqual([[questionnaire]])
  })

  it('compteur, pastille et état d’un quiz', () => {
    expect([compteurQuiz({ reponses: 1, attendus: 3 }), compteurQuiz({ reponses: 2, attendus: 3 })]).toEqual(['1 passé sur 3', '2 passés sur 3'])
    expect(pastilleQuiz({ reponses: 2, attendus: 3 })).toEqual({ texte: '1 en attente', classe: 'oq-attente' })
    expect(pastilleQuiz({ reponses: 3, attendus: 3 })).toEqual({ texte: 'Tous les quiz passés', classe: 'app-pastille-verte' })
    const repondu = { date: '2026-12-05', heure: '17:42' }
    expect(etatQuiz({ repondu: null })).toBe('En attente')
    expect(etatQuiz({ repondu, resultat: { score: 5, total: 5, pourcentage: null } })).toBe('Passé le 05/12/2026 à 17 h 42 · à corriger')
  })

  it('envoi mixte d’avant la SCRUM-278 : la corbeille de l’onglet Quiz ne retire que ses quiz', () => {
    const mixte = { ...envoi(document, quiz), destinataires: [SOPHIE] }
    expect(questionAnnuler(mixte, true)).toBe('Retirer les quiz de cet envoi ?')
    expect(corpsSansQuestionnaires(mixte, estQuiz).elements).toEqual([{ type: 'DOCUMENT', reference: 'CONVOCATION' }])
    expect(numeroDansEnvoi(mixte, 1, estQuiz)).toBe(2)
  })
})

describe('Couleurs des pastilles (SCRUM-172 / 278)', () => {
  it('vert et orange de la charte définis pour toute l’application, en clair et en sombre', () => {
    const css = readFileSync('src/index.css', 'utf8')
    for (const v of ['--c-pastille-verte-fond:#F0FDFA', '--c-pastille-verte:#115E59', '--c-pastille-orange-fond:#FFF7ED', '--c-pastille-orange:#9A3412']) {
      expect(css).toContain(v)
    }
    expect(css.match(/--c-pastille-orange:#FDBA74/g)).toHaveLength(2) // les deux thèmes sombres
  })
})

describe('Frise des envois en mode quiz (SCRUM-278)', () => {
  it('envoi de quiz parti : « 2 passés sur 3 » et « 1 en attente », qui ouvrent les destinataires', async () => {
    const { FriseEnvois } = await import('./FriseEnvois')
    const onDestinataires = vi.fn()
    const parti = { ...PROGRAMME, statut: 'ENVOYE', depart: { date: '2026-12-01', heure: '09:00' },
      elements: [{ type: 'QUESTIONNAIRE', reference: '12', nom: 'Quiz Excel', quiz: true, reponses: 2, attendus: 3 }] }
    render(<FriseEnvois envois={[parti]} session={{ id: 5, date_debut: '2026-12-07', date_fin: '2026-12-11' }} reponses="quiz"
                        onModifier={vi.fn()} onSupprimer={vi.fn()} onOuvrir={vi.fn()} onEnvoyer={vi.fn()} onDestinataires={onDestinataires} />)
    fireEvent.click(screen.getByRole('button', { name: '2 passés sur 3' }))
    fireEvent.click(screen.getByRole('button', { name: '1 en attente' }))
    expect(onDestinataires).toHaveBeenCalledTimes(2)
  })
})
