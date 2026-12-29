import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { oublierIaActive } from '../parametres/useIaActive'
import * as service from './service'
import { appliquerProposition, etapesAttente, sourceIa } from './serviceIA'

// SCRUM-308 « Remplir une nouvelle formation avec l'IA » : bandeau, fenêtre « Remplir la formation avec l'IA »,
// attente, blocs « Proposé · à relire » ; GET /organisme/parametres/ et POST /formations/ia/proposition/ simulés
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })
const COMPTE = { id: 7, email: 'marie@centre.fr', prenom: 'Marie', nom: 'Arnaud', role: 'GESTIONNAIRE', organisme: { id: 3, raison_sociale: 'Centre' } }
const PROPOSITION = {
  intitule: 'Excel – niveau intermédiaire', duree_heures: 14, modalite: null,
  objectifs: ['Utiliser les fonctions RECHERCHEX et SI', 'Créer un tableau croisé dynamique'],
  valeurs: { public: ['Salariés'], besoin: 'Gagner du temps', prerequis: 'Bases d’Excel', methodes: ['Exposés'], acces: ['Formulaire'],
    delai: '15 jours', ref_handicap: 'Sophie Martin', positionnement: ['Questionnaire de positionnement'], evaluation: ['QCM'],
    reconnaissance: 'ATTESTATION', nature_action: 'Action de formation', document: 'Attestation de réalisation', satisfaction: ['À chaud (fin de formation)'] },
  sources: { intitule: 'PDF', duree_heures: 'PDF', objectifs: 'IA', public: 'PDF', besoin: 'IA', delai: 'FORMATIONS', ref_handicap: 'PARAMETRES' },
  blocs_proposes: ['public', 'objectifs', 'methodes', 'acces', 'handicap', 'positionnement', 'evaluation', 'suivi', 'satisfaction'],
  nom_source: 'programme-excel.pdf',
}

function simuler({ iaActive = true, proposition = () => ok(PROPOSITION) } = {}) {
  const fetchMock = vi.fn(async (url, options = {}) => {
    if (url.endsWith('/organisme/parametres/')) return ok({ identite: { ia_active: iaActive } })
    if (url.includes('/formations/ia/proposition/')) return proposition(options)
    return ok(COMPTE)
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
const appelsIa = (fetchMock) => fetchMock.mock.calls.filter(([u]) => u.includes('/formations/ia/proposition/'))

async function ouvrir(adresse = '/formations/nouvelle') {
  const router = createMemoryRouter(routes, { initialEntries: [adresse] })
  render(<RouterProvider router={router} />)
  await screen.findByRole('heading', { name: 'Informations de base' })
  return router
}
const tuile = (nom) => screen.getByRole('button', { name: new RegExp(`^${nom} :`) })
const fichierPdf = () => new File(['%PDF'], 'programme-excel.pdf', { type: 'application/pdf' })

async function importer(fetchMock) {
  fireEvent.click(await screen.findByRole('button', { name: '✨ Importer un document' }))
  const fenetre = screen.getByRole('dialog', { name: '✨ Remplir la formation avec l’IA' })
  fireEvent.change(within(fenetre).getByTestId('ia-fichier'), { target: { files: [fichierPdf()] } })
  fireEvent.click(within(fenetre).getByRole('button', { name: '✨ Remplir les blocs' }))
  await screen.findByText(/L’IA a préparé 9 blocs/)
  return appelsIa(fetchMock)
}

beforeEach(() => service.chargerExemples())
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); oublierIaActive() })

describe('bandeau « Gagnez du temps avec l’IA » (SCRUM-308)', () => {
  it('nouvelle formation, IA activée : bandeau et ses deux boutons', async () => {
    simuler()
    await ouvrir()
    expect(await screen.findByRole('region', { name: 'Gagnez du temps avec l’IA' })).toBeTruthy()
    expect(screen.getByText('Importez un ancien programme ou décrivez la formation en quelques phrases : l’IA remplit les blocs, vous relisez et validez.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Décrire en quelques phrases' })).toBeTruthy()
  })

  it('absent si l’IA est désactivée, et en modification', async () => {
    simuler({ iaActive: false })
    await ouvrir()
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled())
    expect(screen.queryByText('Gagnez du temps avec l’IA')).toBeNull()
    cleanup(); oublierIaActive(); simuler()
    const [f] = await service.listerFormations()
    await ouvrir(`/formations/${f.id}/modifier`)
    await act(async () => {})
    expect(screen.queryByText('Gagnez du temps avec l’IA')).toBeNull()
  })
})

describe('fenêtre « Remplir la formation avec l’IA » (SCRUM-308)', () => {
  it('sans fichier : zone en orange et « Ajoutez d’abord un document », aucun appel', async () => {
    const fetchMock = simuler()
    await ouvrir()
    fireEvent.click(await screen.findByRole('button', { name: '✨ Importer un document' }))
    const fenetre = screen.getByRole('dialog', { name: '✨ Remplir la formation avec l’IA' })
    expect(within(fenetre).getByRole('radio', { name: /À partir d’un document/ }).getAttribute('aria-checked')).toBe('true')
    expect(within(fenetre).getByText(/Vos données ne servent pas à entraîner l’IA/)).toBeTruthy()
    fireEvent.click(within(fenetre).getByRole('button', { name: '✨ Remplir les blocs' }))
    expect(within(fenetre).getByRole('alert').textContent).toBe('Ajoutez d’abord un document')
    expect(within(fenetre).getByRole('button', { name: /Glissez votre fichier ici/ }).className).toContain('err')
    expect(appelsIa(fetchMock)).toHaveLength(0)
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Annuler' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('quelques phrases : texte trop court refusé, puis envoi du texte et des réponses déjà saisies', async () => {
    const fetchMock = simuler()
    await ouvrir()
    fireEvent.change(screen.getByLabelText('Intitulé de la formation', { exact: false }), { target: { value: 'Mon titre' } })
    fireEvent.click(await screen.findByRole('button', { name: 'Décrire en quelques phrases' }))
    const fenetre = screen.getByRole('dialog', { name: '✨ Remplir la formation avec l’IA' })
    fireEvent.change(within(fenetre).getByLabelText('Décrivez votre formation'), { target: { value: 'Excel 14 h' } })
    fireEvent.click(within(fenetre).getByRole('button', { name: '✨ Remplir les blocs' }))
    expect(within(fenetre).getByRole('alert').textContent).toBe('Décrivez un peu plus votre formation')
    fireEvent.change(within(fenetre).getByLabelText('Décrivez votre formation'), { target: { value: 'Excel niveau intermédiaire, 14 h pour des salariés.' } })
    fireEvent.click(within(fenetre).getByRole('button', { name: '✨ Remplir les blocs' }))
    expect(await screen.findByText(/L’IA a préparé 9 blocs à partir de « programme-excel.pdf »/)).toBeTruthy()
    const corps = appelsIa(fetchMock)[0][1].body
    expect([corps.get('texte'), corps.get('intitule'), corps.get('modalite'), corps.get('fichier')]).toEqual(
      ['Excel niveau intermédiaire, 14 h pour des salariés.', 'Mon titre', '', null])
    expect(JSON.parse(corps.get('valeurs'))).toEqual({ nature_action: 'Action de formation' })
  })

  it('erreur du serveur affichée sous la zone concernée', async () => {
    simuler({ proposition: () => ok({ code: 'FORMAT_INVALIDE', detail: 'Format non pris en charge',
      erreurs: [{ champ: 'fichier', code: 'FORMAT_INVALIDE', message: 'Format non pris en charge' }] }, 400) })
    await ouvrir()
    fireEvent.click(await screen.findByRole('button', { name: '✨ Importer un document' }))
    const fenetre = screen.getByRole('dialog', { name: '✨ Remplir la formation avec l’IA' })
    const zone = within(fenetre).getByRole('button', { name: /Glissez votre fichier ici/ })
    fireEvent.drop(zone, { dataTransfer: { files: [new File(['x'], 'tableau.xlsx')] } })
    fireEvent.click(within(fenetre).getByRole('button', { name: '✨ Remplir les blocs' }))
    expect((await within(await screen.findByRole('dialog', { name: '✨ Remplir la formation avec l’IA' })).findByRole('alert')).textContent).toBe('Format non pris en charge')
    expect(screen.getByText('tableau.xlsx')).toBeTruthy()
  })

  it('attente : les étapes avancent, une coche par étape passée', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    let repondre
    simuler({ proposition: () => new Promise((r) => { repondre = r }) })
    await ouvrir()
    fireEvent.click(await screen.findByRole('button', { name: '✨ Importer un document' }))
    fireEvent.change(screen.getByTestId('ia-fichier'), { target: { files: [fichierPdf()] } })
    fireEvent.click(screen.getByRole('button', { name: '✨ Remplir les blocs' }))
    const attente = await screen.findByRole('dialog', { name: '✨ L’IA remplit votre formation' })
    const lignes = () => [...attente.querySelectorAll('li')].map((li) => li.className)
    expect(lignes()).toEqual(['en-cours', '', '', '', ''])
    expect(within(attente).getByText('Lecture du document : en cours')).toBeTruthy()
    act(() => { vi.advanceTimersByTime(10000) })
    expect(lignes()).toEqual(['faite', 'faite', 'faite', 'faite', 'en-cours'])
    await act(async () => { repondre(ok(PROPOSITION)) })
    expect(await screen.findByText(/L’IA a préparé 9 blocs/)).toBeTruthy()
    expect(etapesAttente('phrases')[0]).toBe('Lecture de votre description')
  })
})

describe('proposition de l’IA dans la nouvelle formation (SCRUM-308)', () => {
  it('blocs « Proposé · à relire », Formateurs, Tarif et Indicateurs « À compléter », sources', async () => {
    const fetchMock = simuler()
    await ouvrir()
    const appels = await importer(fetchMock)
    expect(appels[0][1].body.get('fichier').name).toBe('programme-excel.pdf')
    expect(screen.getByText(/9 blocs à relire \(marqués ✨\)\. Il reste 3 blocs à compléter par vous : Formateurs, Tarif et Indicateurs de résultats\. Rien n’est enregistré tant que vous n’avez pas cliqué sur Valider\./)).toBeTruthy()
    expect(screen.getByLabelText('Intitulé de la formation', { exact: false }).value).toBe('Excel – niveau intermédiaire')
    expect(screen.getByLabelText('Durée (en heures)', { exact: false }).value).toBe('14')
    expect(screen.getByLabelText('Intitulé de la formation', { exact: false }).className).toContain('ia-propose')
    expect(screen.getAllByText('✨ Repris du PDF')).toHaveLength(2)
    for (const nom of ['Public et prérequis', 'Objectifs', 'Méthodes et moyens', 'Accès et inscription', 'Accessibilité handicap',
      'Évaluation avant la formation', 'Évaluation des acquis', 'Reconnaissance et document remis', 'Satisfaction']) {
      expect(tuile(nom).getAttribute('aria-label')).toBe(`${nom} : proposé par l’IA, à relire`)
      expect(tuile(nom).textContent).toContain('✨ Proposé · à relire')
    }
    expect(tuile('Formateurs').textContent).toBe('FormateursÀ compléter')
    expect(tuile('Tarif et financement').textContent).toBe('Tarif et financementÀ compléter')
    expect(tuile('Indicateurs de résultats').textContent).toBe('Indicateurs de résultatsÀ compléter')
    // Dans les blocs : la source de chaque champ, et les messages des blocs que l'IA ne remplit pas
    fireEvent.click(tuile('Accessibilité handicap'))
    const bloc = screen.getByRole('dialog', { name: 'Informations de la formation' })
    expect(within(bloc).getByText('✨ Proposition de l’IA : relisez et modifiez si besoin.')).toBeTruthy()
    expect(within(bloc).getByText('Repris de vos Paramètres').className).toBe('ia-source repris')
    expect(within(bloc).getByLabelText(/Référent handicap/).value).toBe('Sophie Martin')
    fireEvent.click(within(bloc).getByRole('button', { name: '← Précédent' }))
    expect(within(bloc).getByText('L’IA ne fixe jamais vos prix : à compléter par vous.')).toBeTruthy()
    fireEvent.click(tuile('Indicateurs de résultats'))
    expect(screen.getByText('L’IA n’invente pas de résultats : indiquez vos résultats déjà mesurés, ou comment ils seront collectés.')).toBeTruthy()
    fireEvent.click(tuile('Tarif et financement'))
    fireEvent.click(within(bloc).getByRole('button', { name: '← Précédent' }))
    expect(within(bloc).getByText('Repris de vos formations')).toBeTruthy()
    fireEvent.click(within(bloc).getByRole('button', { name: '← Précédent' }))
    expect(within(bloc).getByText('L’IA ne choisit pas vos formateurs : sélectionnez-les.')).toBeTruthy()
  })

  it('« Quitter sans sauvegarder » : rien n’est enregistré', async () => {
    const fetchMock = simuler()
    const avant = (await service.listerFormations()).length
    const router = await ouvrir()
    await importer(fetchMock)
    fireEvent.click(screen.getByRole('button', { name: 'Quitter sans sauvegarder' }))
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Quitter sans sauvegarder ?' })).getByRole('button', { name: 'Quitter sans sauvegarder' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/formations'))
    expect((await service.listerFormations()).length).toBe(avant)
    expect(fetchMock.mock.calls.filter(([u]) => /\/formations\/(\d+\/)?$/.test(u))).toHaveLength(0)
  })

  it('IA indisponible (503) : message, le formulaire reste utilisable à la main', async () => {
    simuler({ proposition: () => ok({ code: 'IA_INDISPONIBLE', detail: 'x' }, 503) })
    await ouvrir()
    fireEvent.click(await screen.findByRole('button', { name: 'Décrire en quelques phrases' }))
    fireEvent.change(screen.getByLabelText('Décrivez votre formation'), { target: { value: 'Excel niveau intermédiaire, 14 h pour des salariés.' } })
    fireEvent.click(screen.getByRole('button', { name: '✨ Remplir les blocs' }))
    expect(await screen.findByText('L’IA n’est pas disponible pour le moment, réessayez plus tard.')).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.change(screen.getByLabelText('Intitulé de la formation', { exact: false }), { target: { value: 'Saisie à la main' } })
    expect(screen.getByLabelText('Intitulé de la formation', { exact: false }).value).toBe('Saisie à la main')
    expect(screen.getByRole('region', { name: 'Gagnez du temps avec l’IA' })).toBeTruthy()
  })

  it('serveur injoignable : même message ; sources et proposition appliquée', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      if (url.includes('/formations/ia/proposition/')) throw new TypeError('réseau')
      return url.endsWith('/organisme/parametres/') ? ok({ identite: { ia_active: true } }) : ok(COMPTE)
    }))
    await ouvrir()
    fireEvent.click(await screen.findByRole('button', { name: 'Décrire en quelques phrases' }))
    fireEvent.change(screen.getByLabelText('Décrivez votre formation'), { target: { value: 'Excel niveau intermédiaire, 14 h pour des salariés.' } })
    fireEvent.click(screen.getByRole('button', { name: '✨ Remplir les blocs' }))
    expect(await screen.findByText('L’IA n’est pas disponible pour le moment, réessayez plus tard.')).toBeTruthy()
    expect(sourceIa('PDF', null).texte).toBe('✨ Repris de votre description')
    expect(sourceIa('PDF', 'cours.pptx').texte).toBe('✨ Repris du document')
    const { form, contexte } = appliquerProposition({ title: 'Garder', duree: '', modalite: 'Présentiel', values: { objectifs: ['A'] } },
      { ...PROPOSITION, intitule: null, duree_heures: 3.5, modalite: 'MIXTE', objectifs: [], nom_source: null })
    expect([form.title, form.duree, form.modalite, form.values.objectifs, contexte.nomSource]).toEqual(['Garder', '3,5', 'Mixte', ['A'], null])
  })
})
