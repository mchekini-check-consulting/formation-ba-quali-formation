import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { FenetreChoixModeles } from './FenetreChoixModeles'

// SCRUM-171 « Choisir des documents dans mes modèles pour un envoi » ; SCRUM-284 (maquettes 284_1 à 284_5) : la fenêtre
// reprend l'affichage de la Bibliothèque, limité au type de l'onglet. Backend simulé : GET /modeles/ et /formulaires/ ne
// renvoient que la Bibliothèque du centre connecté (vérifié côté backend)
const EXCEL = {
  id: 5, formation_id: 7, formation_intitule: 'Excel avancé', date_debut: '2026-12-03', date_fin: '2026-12-05', modalite: 'PRESENTIEL',
  lieu: 'Lyon', nombre_places: 8, formateurs: [], entreprises: [], nombre_apprenants: 1, nombre_formateurs: 0,
  nombre_entreprises: 0, nombre_jours: 3,
}
const MODELES = [
  { type: 'PROGRAMME', nom: 'Programme de la formation', statut: 'ORIGINE', contenu: '<p>Programme</p>', variables: [] },
  { type: 'CONVENTION', nom: 'Convention de formation', statut: 'PERSONNALISE', contenu: '<p>Convention</p>', variables: [] },
  { type: 'CONVOCATION', nom: 'Convocation', statut: 'IMPORTE', contenu: '<p>Convocation</p>', variables: [] },
]
const FORMULAIRES = [
  { id: 'origine-SAT', code_origine: 'SAT', nom: 'Satisfaction à chaud', statut: 'ORIGINE' },
  { id: 9, code_origine: null, nom: 'Mon test de positionnement', statut: 'CREE' },
]
const DOSSIER = {
  formation: { id: 7, intitule: 'Excel avancé' },
  modeles: [{ id: 21, origine: 'CREE', nom: 'Support Excel', contenu: '<p>Support</p>', variables: [] },
    { id: 22, origine: 'COPIE', type: 'CERTIFICAT', nom: 'Certificat de réalisation', contenu: '<p>Certificat</p>', variables: [] }],
}
const FORMULAIRES_FORMATION = { formulaires: [{ id: 50, type: 'QUESTIONNAIRE', nom: 'Satisfaction Excel', cree: false, contenu: { sections: [] } },
  { id: 51, type: 'QUIZ', nom: 'Quiz Excel avancé', cree: true, contenu: { sections: [] } }] }
const ok = (json, status = 200) => ({ ok: true, status, json: async () => json })

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

async function ouvrirFenetre() {
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/sessions/5/')) return ok(EXCEL)
    if (url.endsWith('/sessions/5/envois/')) return ok({ envois: [] })
    if (url.endsWith('/modeles/') && !url.includes('/formations/')) return ok({ modeles: MODELES })
    if (url.endsWith('/formations/7/modeles/')) return ok(DOSSIER)
    if (url.endsWith('/formations/7/formulaires/')) return ok(FORMULAIRES_FORMATION)
    if (url.includes('/formulaires/?type=QUESTIONNAIRE')) return ok({ formulaires: FORMULAIRES })
    if (url.endsWith('/sessions/5/entreprises/')) return ok({ entreprises: [] })
    if (url.endsWith('/sessions/5/apprenants/')) return ok({ apprenants: [] })
    if (url.endsWith('/sessions/5/formateurs/')) return ok({ formateurs: [] })
    return ok([])
  }))
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/sessions/5'] })} />)
  fireEvent.click(await screen.findByRole('tab', { name: 'Documents' }))
  fireEvent.click(await screen.findByRole('button', { name: '+ Ajouter un document' }))
  const panneau = await screen.findByRole('dialog', { name: 'Ajouter un envoi' })
  await within(panneau).findByRole('heading', { name: /Quoi/ })
  fireEvent.click(within(panneau).getByRole('button', { name: 'Choisir dans mes modèles' }))
  return { panneau, fenetre: screen.getByRole('dialog', { name: 'Choisir dans mes modèles' }) }
}
const cartes = (fenetre) => within(fenetre).queryAllByRole('article').map((a) => a.getAttribute('aria-label'))
const choisis = (panneau) => {
  const liste = within(panneau).queryByRole('list', { name: 'Documents et questionnaires choisis' })
  return liste ? within(liste).getAllByRole('listitem').map((l) => l.textContent) : []
}
const ouvrirTypes = (fenetre) => fireEvent.click(within(fenetre).getByRole('button', { name: 'Documents types, 3 modèles' }))

describe('Choisir dans mes modèles, onglet Documents (SCRUM-171, SCRUM-284)', () => {
  it('accueil (284_1) : documents types et, à côté, la formation de la session ; ni documents importés, ni questionnaire, ni quiz', async () => {
    const { fenetre } = await ouvrirFenetre()
    expect(within(fenetre).getByText('Onglet Documents · documents uniquement')).toBeTruthy()
    expect(within(fenetre).getByRole('heading', { name: 'Modèles communs' })).toBeTruthy()
    expect(within(fenetre).getByRole('button', { name: 'Documents types, 3 modèles' })).toBeTruthy()
    expect(within(fenetre).queryByRole('button', { name: /^Questionnaires/ })).toBeNull()
    expect(within(fenetre).queryByRole('button', { name: /^Quiz/ })).toBeNull()
    expect(within(fenetre).getByRole('button', { name: 'Ouvrir le dossier Excel avancé, 2 documents' })).toBeTruthy()
    expect(within(fenetre).queryByText('Documents importés')).toBeNull()
    expect(within(fenetre).getByRole('region', { name: /Formations/ }).parentElement.className).toBe('cm-accueil')
    expect(within(fenetre).getByText('Aucun modèle sélectionné')).toBeTruthy()
    expect(within(fenetre).getByRole('button', { name: 'Ajouter à l’envoi' }).disabled).toBe(true)
  })

  it('documents types (284_2) : cartes avec statut, « Sélectionné », compteur ; « Retour » garde la sélection', async () => {
    const { panneau, fenetre } = await ouvrirFenetre()
    ouvrirTypes(fenetre)
    expect(within(fenetre).getByText('Documents types', { selector: '[aria-current="page"]' })).toBeTruthy()
    expect(cartes(fenetre)).toEqual(['Programme de la formation', 'Convention de formation', 'Convocation'])
    expect(within(fenetre).getByText('Personnalisé')).toBeTruthy()
    fireEvent.click(within(fenetre).getByRole('checkbox', { name: 'Sélectionner Convocation' }))
    fireEvent.click(within(fenetre).getByRole('checkbox', { name: 'Sélectionner Programme de la formation' }))
    expect(within(fenetre).getByRole('checkbox', { name: 'Sélectionné Convocation' }).checked).toBe(true)
    expect(within(fenetre).getByText('modèles sélectionnés')).toBeTruthy()
    fireEvent.click(within(fenetre).getByRole('button', { name: '← Retour' }))
    expect(within(fenetre).getByRole('button', { name: 'Documents types, 3 modèles' })).toBeTruthy()
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Ajouter à l’envoi (2)' }))
    await waitFor(() => expect(choisis(panneau)).toEqual(['ConvocationDocument', 'Programme de la formationDocument']))
    expect(screen.queryByRole('dialog', { name: 'Choisir dans mes modèles' })).toBeNull()
  })

  it('critère 2 : Formations › la formation liste ses documents (aussi ses documents types adaptés), qui peuvent être ajoutés', async () => {
    const { panneau, fenetre } = await ouvrirFenetre()
    fireEvent.click(within(fenetre).getByRole('button', { name: /^Ouvrir le dossier Excel avancé/ }))
    expect(within(within(fenetre).getByRole('navigation', { name: 'Fil d\'Ariane' })).getByText('Formations')).toBeTruthy()
    expect(cartes(fenetre)).toEqual(['Support Excel', 'Certificat de réalisation'])
    expect(within(within(fenetre).getByRole('article', { name: 'Certificat de réalisation' })).getByText('Modèle de la formation')).toBeTruthy()
    fireEvent.click(within(fenetre).getByRole('checkbox', { name: 'Sélectionner Support Excel' }))
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Mes modèles' })) // retour à l'accueil par le fil d'Ariane
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Ajouter à l’envoi (1)' }))
    await waitFor(() => expect(choisis(panneau)).toEqual(['Support ExcelDocument']))
  })

  it('dossier de la formation dans l’onglet Documents : ni ses questionnaires ni ses quiz (décision BA)', async () => {
    const { fenetre } = await ouvrirFenetre()
    fireEvent.click(within(fenetre).getByRole('button', { name: /^Ouvrir le dossier Excel avancé/ }))
    expect(within(fenetre).queryByText('Satisfaction Excel')).toBeNull()
    expect(within(fenetre).queryByText('Quiz Excel avancé')).toBeNull()
  })

  it('élément déjà dans l’étape 1 : coché, grisé, « Déjà ajouté », pas ajouté deux fois', async () => {
    const { panneau, fenetre } = await ouvrirFenetre()
    ouvrirTypes(fenetre)
    fireEvent.click(within(fenetre).getByRole('checkbox', { name: /Convocation/ }))
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Ajouter à l’envoi (1)' }))
    await waitFor(() => expect(choisis(panneau)).toEqual(['ConvocationDocument']))
    fireEvent.click(within(panneau).getByRole('button', { name: 'Choisir dans mes modèles' }))
    const seconde = screen.getByRole('dialog', { name: 'Choisir dans mes modèles' })
    ouvrirTypes(seconde)
    const deja = within(seconde).getByRole('checkbox', { name: 'Déjà ajouté Convocation' })
    expect([deja.checked, deja.disabled]).toEqual([true, true])
    fireEvent.click(within(seconde).getByRole('checkbox', { name: /Programme/ }))
    fireEvent.click(within(seconde).getByRole('button', { name: 'Ajouter à l’envoi (1)' }))
    await waitFor(() => expect(choisis(panneau)).toEqual(['ConvocationDocument', 'Programme de la formationDocument']))
  })

  it('CA5 : « Annuler » ou la croix -> fenêtre fermée, étape 1 inchangée, panneau ouvert ; Échap ne ferme que la fenêtre', async () => {
    const { panneau, fenetre } = await ouvrirFenetre()
    ouvrirTypes(fenetre)
    fireEvent.click(within(fenetre).getByRole('checkbox', { name: /Programme/ }))
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Annuler' }))
    expect(screen.queryByRole('dialog', { name: 'Choisir dans mes modèles' })).toBeNull()
    expect(choisis(panneau)).toEqual([])
    fireEvent.click(within(panneau).getByRole('button', { name: 'Choisir dans mes modèles' }))
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Choisir dans mes modèles' })).getByRole('button', { name: 'Fermer' }))
    expect(screen.queryByRole('dialog', { name: 'Choisir dans mes modèles' })).toBeNull()
    fireEvent.click(within(panneau).getByRole('button', { name: 'Choisir dans mes modèles' }))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Choisir dans mes modèles' })).toBeNull()
    expect(screen.getByRole('dialog', { name: 'Ajouter un envoi' })).toBeTruthy()
    expect(choisis(panneau)).toEqual([])
  })
})

describe('Choisir dans mes modèles, onglets Questionnaires et Quiz (SCRUM-284)', () => {
  const BIBLIOTHEQUE = [
    { type: 'DOCUMENT', reference: 'CONVOCATION', nom: 'Convocation', statut: 'Modèle d’origine' },
    { type: 'QUESTIONNAIRE', reference: '3', nom: 'Satisfaction à chaud', statut: 'Modèle d’origine', contenu: { sections: [] }, variables: [] },
    { type: 'QUESTIONNAIRE', reference: '4', nom: 'Quiz Excel', quiz: true, statut: 'Créé par vous' },
  ]

  it('Questionnaires (284_4) : seulement la rubrique Questionnaires ; « Mes modèles » revient à l’accueil', () => {
    render(<FenetreChoixModeles bibliotheque={BIBLIOTHEQUE} choisis={[]} type="QUESTIONNAIRE" onAjouter={() => {}} onFermer={() => {}} />)
    expect(screen.getByText('Onglet Questionnaires · questionnaires uniquement')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Documents types/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Questionnaires, 1 questionnaire' }))
    expect(cartes(document.body)).toEqual(['Satisfaction à chaud'])
    fireEvent.click(screen.getByRole('button', { name: 'Mes modèles' }))
    expect(screen.getByRole('button', { name: 'Questionnaires, 1 questionnaire' })).toBeTruthy()
  })

  it('Quiz (284_5) : directement les quiz ; « Retour » ferme la fenêtre', () => {
    const onFermer = vi.fn()
    const onAjouter = vi.fn()
    render(<FenetreChoixModeles bibliotheque={BIBLIOTHEQUE} choisis={[]} type="QUIZ" onAjouter={onAjouter} onFermer={onFermer} />)
    expect(screen.getByText('Onglet Quiz · quiz uniquement')).toBeTruthy()
    expect(cartes(document.body)).toEqual(['Quiz Excel'])
    fireEvent.click(screen.getByRole('checkbox', { name: 'Sélectionner Quiz Excel' }))
    expect(screen.getByText('modèle sélectionné')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter à l’envoi (1)' }))
    expect(onAjouter).toHaveBeenCalledWith([BIBLIOTHEQUE[2]])
    fireEvent.click(screen.getByRole('button', { name: '← Retour' }))
    expect(onFermer).toHaveBeenCalled()
  })

  it('un seul choix (fichier d’un envoi du plan type) : cocher un autre modèle remplace le premier ; dossier vide', () => {
    render(<FenetreChoixModeles bibliotheque={[BIBLIOTHEQUE[0], { ...BIBLIOTHEQUE[0], reference: 'DEVIS', nom: 'Devis' }]} choisis={[]}
                                type="DOCUMENT" unique sousTitre="Pour l’envoi « Devis »" onAjouter={() => {}} onFermer={() => {}} />)
    expect(screen.getByText('Pour l’envoi « Devis »')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Documents types, 2 modèles' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Sélectionner Devis' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Sélectionner Convocation' }))
    expect(screen.getByRole('checkbox', { name: 'Sélectionner Devis' }).checked).toBe(false)
    expect(screen.getByRole('button', { name: 'Choisir' }).disabled).toBe(false)
  })

  it('Questionnaires : dossier de la formation de la session, à part des modèles communs (retour BA)', () => {
    const avecFormation = [...BIBLIOTHEQUE,
      { type: 'QUESTIONNAIRE', reference: '50', nom: 'Satisfaction Excel', statut: 'Modèle de la formation', dossier: 'Excel avancé', copie: true }]
    render(<FenetreChoixModeles bibliotheque={avecFormation} choisis={[]} type="QUESTIONNAIRE" onAjouter={() => {}} onFermer={() => {}} />)
    expect(screen.getByText('Les questionnaires propres à la formation de cette session.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Ouvrir le dossier Excel avancé, 1 questionnaire' }))
    expect(cartes(document.body)).toEqual(['Satisfaction Excel'])
    fireEvent.click(screen.getByRole('button', { name: '← Retour' }))
    fireEvent.click(screen.getByRole('button', { name: 'Questionnaires, 1 questionnaire' }))
    expect(cartes(document.body)).toEqual(['Satisfaction à chaud'])
  })

  it('Quiz : la formation a ses quiz -> accueil avec la rubrique Quiz et la formation ; « Retour » revient à l’accueil', () => {
    const avecFormation = [...BIBLIOTHEQUE,
      { type: 'QUESTIONNAIRE', reference: '51', nom: 'Quiz Excel avancé', quiz: true, statut: 'Créé pour la formation', dossier: 'Excel avancé' }]
    const onFermer = vi.fn()
    render(<FenetreChoixModeles bibliotheque={avecFormation} choisis={[]} type="QUIZ" onAjouter={() => {}} onFermer={onFermer} />)
    fireEvent.click(screen.getByRole('button', { name: 'Quiz, 1 quiz' }))
    expect(cartes(document.body)).toEqual(['Quiz Excel'])
    fireEvent.click(screen.getByRole('button', { name: '← Retour' }))
    expect(onFermer).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Ouvrir le dossier Excel avancé, 1 quiz' }))
    expect(cartes(document.body)).toEqual(['Quiz Excel avancé'])
    fireEvent.click(screen.getByRole('button', { name: 'Mes modèles' }))
    expect(screen.getByRole('button', { name: 'Quiz, 1 quiz' })).toBeTruthy()
  })

  it('dossier sans modèle : message', () => {
    render(<FenetreChoixModeles bibliotheque={[]} choisis={[]} type="QUIZ" onAjouter={() => {}} onFermer={() => {}} />)
    expect(screen.getByText('Aucun modèle dans ce dossier.')).toBeTruthy()
  })
})
