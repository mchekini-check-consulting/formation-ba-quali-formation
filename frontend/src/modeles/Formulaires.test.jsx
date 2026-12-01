import { cleanup, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { PageFormulaire } from './formulaires/PageFormulaire'
import { statutFormulaire } from './serviceApi'

// SCRUM-235 « Disposer des questionnaires d'origine et de la rubrique Quiz » (RG40 à RG44, RG50, RG53) :
// GET /formulaires/?type=QUESTIONNAIRE|QUIZ simulé
const NOMS = ['Analyse du besoin et positionnement', 'Analyse du besoin de l\'entreprise', 'Satisfaction à chaud',
  'Satisfaction à froid (effets de la formation)', 'Avis de l\'entreprise cliente', 'Avis du formateur',
  'Avis du financeur', 'Formulaire de réclamation']
const CONTENU = {
  introduction: 'Merci d\'avoir suivi la formation « {{formation_intitule}} ».',
  sections: [
    { titre: '1. Avant la formation', questions: [
      { texte: 'Les informations reçues étaient claires', type: 'echelle_1_5', options: ['Échelle 1 à 5'], obligatoire: true },
      { texte: 'Vous êtes', type: 'choix_unique', options: ['Apprenant', 'Financeur'], obligatoire: false },
    ] },
    { titre: '2. Après', questions: [{ texte: 'Un commentaire ?', type: 'texte_long', options: [], obligatoire: false }] },
  ],
}
const VARIABLES = [{ code: 'formation_intitule', libelle: 'Intitulé de la formation' }]
const origine = (nom, i) => ({ id: `origine-CODE${i}`, code_origine: `CODE${i}`, type: 'QUESTIONNAIRE', nom, statut: 'ORIGINE',
  contenu: CONTENU, date_maj: null, nom_fichier_importe: null, variables: VARIABLES })
const QUESTIONNAIRES = NOMS.map(origine)
const ok = (json) => ({ ok: true, status: 200, json: async () => json })

function simulerBackend({ questionnaires = QUESTIONNAIRES, quiz = [] } = {}) {
  const fetchMock = vi.fn(async (url) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/formulaires/?type=QUESTIONNAIRE')) return ok({ formulaires: questionnaires })
    if (url.endsWith('/formulaires/?type=QUIZ')) return ok({ formulaires: quiz })
    return ok([])
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function afficher(adresse) {
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [adresse] })} />)
}
const carte = (nom) => screen.findByRole('article', { name: nom })
const cartes = () => screen.getAllByRole('article').filter((a) => a.classList.contains('mod-modele'))

describe('Rubrique Questionnaires (SCRUM-235)', () => {
  it('CA1 : les 8 questionnaires en cartes, sans étiquette ni bouton en haut de la liste (RG50, RG53)', async () => {
    const fetchMock = simulerBackend()
    afficher('/bibliotheque/questionnaires')
    await carte('Formulaire de réclamation')
    expect(cartes().map((c) => c.getAttribute('aria-label'))).toEqual(NOMS)
    expect(document.querySelector('.mod-statut-pastille')).toBeNull()
    expect(screen.queryByText('Modèle d’origine')).toBeNull()
    expect(document.querySelector('.frm-barre-actions')).toBeNull()
    expect(screen.getByRole('navigation', { name: 'Fil d\'Ariane' }).textContent).toBe('Bibliothèque › Questionnaires')
    expect(fetchMock.mock.calls.some(([url]) => url.endsWith('/formulaires/?type=QUESTIONNAIRE'))).toBe(true)
  })

  it('CA3 : une carte : vignette de la page (titre, premières questions), nom avec son repère et « Dupliquer » (inactif)', async () => {
    simulerBackend()
    afficher('/bibliotheque/questionnaires')
    const satisfaction = await carte('Satisfaction à chaud')
    const page = satisfaction.querySelector('.mod-mini .pf-page')
    expect(page.querySelector('h1').textContent).toBe('SATISFACTION À CHAUD') // vignette masquée aux lecteurs d'écran
    expect(page.textContent).toContain('1. Les informations reçues étaient claires')
    expect(page.textContent).toContain('2. Vous êtes')
    expect(page.textContent).toContain('[Intitulé de la formation]')
    expect(satisfaction.querySelector('.mod-modele-nom').className).toContain('mod-type-questionnaire')
    const dupliquer = within(satisfaction).getByRole('button', { name: 'Dupliquer' })
    expect(dupliquer.title).toBe('Bientôt disponible')
    expect(dupliquer.disabled).toBe(true)
    expect(within(satisfaction).queryByRole('button', { name: 'Rétablir le modèle d’origine' })).toBeNull()
  })

  it('CA5 : « Satisfaction à chaud » modifiée et enregistrée : étiquette « Personnalisé » et « Rétablir le modèle d’origine »', async () => {
    const modifiee = { ...QUESTIONNAIRES[2], id: 12, statut: 'PERSONNALISE', date_maj: '2026-11-30T10:00:00Z' }
    simulerBackend({ questionnaires: QUESTIONNAIRES.map((q, i) => (i === 2 ? modifiee : q)) })
    afficher('/bibliotheque/questionnaires')
    const satisfaction = await carte('Satisfaction à chaud')
    expect(within(satisfaction).getByText('Personnalisé').className).toContain('mod-statut-pastille')
    expect(within(satisfaction).getByRole('button', { name: 'Rétablir le modèle d’origine' }).disabled).toBe(true)
    expect(document.querySelectorAll('.mod-statut-pastille')).toHaveLength(1)
  })

  it('RG44 : questionnaire importé « Mon questionnaire » (+ Rétablir), créé « Créé par vous » (sans Rétablir)', async () => {
    const importe = { ...QUESTIONNAIRES[0], id: 3, statut: 'IMPORTE', nom_fichier_importe: 'positionnement.docx' }
    const cree = { ...origine('Mon point d’étape', 9), id: 4, code_origine: null, statut: 'CREE' }
    simulerBackend({ questionnaires: [importe, ...QUESTIONNAIRES.slice(1), cree] })
    afficher('/bibliotheque/questionnaires')
    const etape = await carte('Mon point d’étape')
    expect(within(etape).getByText('Créé par vous')).toBeTruthy()
    expect(within(etape).queryByRole('button', { name: 'Rétablir le modèle d’origine' })).toBeNull()
    const positionnement = screen.getByRole('article', { name: NOMS[0] })
    expect(within(positionnement).getByText('Mon questionnaire')).toBeTruthy()
    expect(within(positionnement).getByRole('button', { name: 'Rétablir le modèle d’origine' })).toBeTruthy()
  })

  it('erreur du serveur : message', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url) => (url.endsWith('/auth/moi')
      ? ok({ id: 1, email: 'camille@organisme.fr' })
      : { ok: false, status: 500, json: async () => ({ code: 'ERREUR', detail: 'Le serveur ne répond pas.' }) })))
    afficher('/bibliotheque/questionnaires')
    expect(await screen.findByText(/Le serveur ne répond pas/)).toBeTruthy()
  })
})

describe('Rubrique Quiz (SCRUM-235)', () => {
  it('CA2 / RG41 : rubrique vide : seulement les deux cartes « Créer un quiz » et « Importer mon quiz »', async () => {
    simulerBackend()
    afficher('/bibliotheque/quiz')
    const creer = await screen.findByRole('button', { name: /^Créer un quiz\s*À partir de zéro$/ })
    const importer = screen.getByRole('button', { name: /^Importer mon quiz\s*Word ou Excel$/ })
    expect([creer.disabled, importer.disabled]).toEqual([false, true]) // « Créer » : SCRUM-238 ; « Importer » : SCRUM-242
    expect(document.querySelectorAll('.frm-depart-carte')).toHaveLength(2)
    expect(document.querySelector('.mod-grille')).toBeNull()
    expect(document.querySelector('.frm-barre-actions')).toBeNull()
    expect(screen.getByRole('navigation', { name: 'Fil d\'Ariane' }).textContent).toBe('Bibliothèque › Quiz')
  })

  it('RG41 : avec des quiz : les cartes et « Importer mon quiz » / « Créer un quiz » en haut à droite', async () => {
    const quiz = { ...origine('Quiz Excel', 1), id: 7, code_origine: null, type: 'QUIZ', statut: 'IMPORTE' }
    simulerBackend({ quiz: [quiz] })
    afficher('/bibliotheque/quiz')
    const carteQuiz = await carte('Quiz Excel')
    expect(within(carteQuiz).getByText('Mon quiz')).toBeTruthy()
    expect(within(carteQuiz).queryByRole('button', { name: 'Rétablir le modèle d’origine' })).toBeNull() // pas d'origine
    const actions = document.querySelector('.frm-barre-actions')
    expect(within(actions).getAllByRole('button').map((b) => b.textContent)).toEqual(['Importer mon quiz', 'Créer un quiz'])
    expect(document.querySelector('.frm-depart')).toBeNull()
  })
})

describe('Page d’un formulaire (vignette, SCRUM-236 et 237)', () => {
  it('en-tête, titre en majuscules, introduction avec [Libellé], parties, numérotation continue et réponses', () => {
    const contenu = { introduction: 'Bonjour {{apprenant_prenom}} {{inconnue}}', sections: [
      { titre: 'Partie A', questions: [
        { texte: 'Échelle', type: 'echelle_1_5', options: [], obligatoire: true },
        { texte: 'Note', type: 'note_0_10', options: [], obligatoire: false },
        { texte: 'Plusieurs', type: 'choix_multiple', options: ['x', 'y'], obligatoire: false },
      ] },
      { titre: 'Partie B', questions: [
        { texte: 'Objectifs', type: 'auto_evaluation_objectifs', options: [], obligatoire: false },
        { texte: 'Oui ou non', type: 'oui_non_precision', options: [], obligatoire: false },
        { texte: 'Court', type: 'texte_court', options: [], obligatoire: false },
        { texte: 'Nombre', type: 'nombre', options: [], obligatoire: false },
        { texte: 'Long', type: 'texte_long', options: [], obligatoire: false },
      ] },
    ] }
    render(<PageFormulaire contenu={contenu} nom="Mon questionnaire" variables={[{ code: 'apprenant_prenom', libelle: 'Prénom' }]} />)
    const page = screen.getByRole('article', { name: 'Mon questionnaire' })
    expect(page.querySelector('.pf-entete').textContent).toBe('LOGONom de l’organisme')
    expect(within(page).getByRole('heading', { level: 1 }).textContent).toBe('MON QUESTIONNAIRE')
    expect(page.querySelector('.pf-intro').textContent).toBe('Bonjour [Prénom] [inconnue]')
    expect(within(page).getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['Partie A', 'Partie B'])
    expect([...page.querySelectorAll('.pf-intitule b')].map((b) => b.textContent)).toEqual(['1.', '2.', '3.', '4.', '5.', '6.', '7.', '8.'])
    expect(page.querySelectorAll('.pf-obligatoire')).toHaveLength(1)
    const [echelle, note] = page.querySelectorAll('.pf-echelle')
    expect(echelle.textContent).toBe('Pas du tout satisfait12345Très satisfait')
    expect(note.querySelectorAll('.pf-echelle-n')).toHaveLength(11)
    expect(page.querySelectorAll('.pf-carre')).toHaveLength(2)
    expect(page.querySelector('.pf-grille').textContent).toContain('Je maîtrise')
    expect([...page.querySelectorAll('.pf-zone')].map((z) => z.textContent))
      .toEqual(['Précisez votre réponse', 'Réponse courte', 'Nombre', 'Réponse longue'])
  })

  it('sans introduction ni partie : seulement l’en-tête et le titre', () => {
    render(<PageFormulaire contenu={{ introduction: '', sections: [] }} nom="Vide" />)
    const page = screen.getByRole('article', { name: 'Vide' })
    expect(page.querySelector('.pf-intro')).toBeNull()
    expect(page.querySelectorAll('.pf-question')).toHaveLength(0)
  })

  it('statutFormulaire : étiquette seulement si le formulaire a changé', () => {
    expect(statutFormulaire({ type: 'QUESTIONNAIRE', statut: 'ORIGINE' })).toBeNull()
    expect(statutFormulaire({ type: 'QUESTIONNAIRE', statut: 'PERSONNALISE' })).toBe('Personnalisé')
    expect(statutFormulaire({ type: 'QUESTIONNAIRE', statut: 'IMPORTE' })).toBe('Mon questionnaire')
    expect(statutFormulaire({ type: 'QUIZ', statut: 'IMPORTE' })).toBe('Mon quiz')
    expect(statutFormulaire({ type: 'QUIZ', statut: 'CREE' })).toBe('Créé par vous')
  })
})
