import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'

// SCRUM-170 « Programmer un envoi depuis l'onglet Documents » : backend simulé
const EXCEL = {
  id: 5, formation_intitule: 'Excel avancé', date_debut: '2026-12-03', date_fin: '2026-12-05', modalite: 'PRESENTIEL',
  lieu: 'Lyon', nombre_places: 8, formateurs: [{ id: 1, prenom: 'Nadia', nom: 'Haddad' }], entreprises: ['Atelier Leroy'],
  nombre_apprenants: 2, nombre_formateurs: 1, nombre_entreprises: 1, nombre_jours: 3,
}
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })

// « Aujourd'hui » fixé au 20/11/2026 à Paris : les envois de décembre 2026 sont à venir
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-20T10:00:00+01:00') }) })
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers() })

function simulerBackend() {
  const fetchMock = vi.fn(async (url, options = {}) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/sessions/5/')) return ok(EXCEL)
    if (url.endsWith('/modeles/')) {
      return ok({ modeles: [{ type: 'PROGRAMME', nom: 'Programme de la formation' }, { type: 'CONVOCATION', nom: 'Convocation' }] })
    }
    if (url.includes('/formulaires/?type=QUESTIONNAIRE')) {
      return ok({ formulaires: [{ id: 'origine-SATISFACTION', nom: 'Satisfaction à chaud' }] })
    }
    if (url.includes('/formulaires/?type=QUIZ')) { // SCRUM-277
      return ok({ formulaires: [{ id: 12, type: 'QUIZ', nom: 'Quiz Excel', statut: 'CREE' }] })
    }
    if (url.endsWith('/sessions/5/entreprises/')) {
      return ok({ entreprises: [{ id: 3, raison_sociale: 'Atelier Leroy', email: 'rh@leroy.fr' }] })
    }
    if (url.endsWith('/sessions/5/apprenants/')) {
      return ok({ nombre_places: 8, apprenants: [
        { id: 11, prenom: 'Sophie', nom: 'Leroy', email: 'sophie@exemple.fr' },
        { id: 12, prenom: 'Thomas', nom: 'Petit', email: '' },
      ] })
    }
    if (url.endsWith('/sessions/5/formateurs/')) {
      return ok({ formateurs: [{ id: 1, prenom: 'Nadia', nom: 'Haddad', email: 'nadia@exemple.fr' }] })
    }
    if (url.endsWith('/sessions/5/envois/') && options.method !== 'POST') return ok({ envois: [] }) // SCRUM-177
    if (url.endsWith('/sessions/5/envois/') && options.method === 'POST') {
      const corps = JSON.parse(options.body)
      const noms = { CONVOCATION: 'Convocation', PROGRAMME: 'Programme de la formation', 'origine-SATISFACTION': 'Satisfaction à chaud' }
      return ok({ id: 1, ...corps, elements: corps.elements.map((e) => ({ ...e, nom: noms[e.reference] })) }, 201)
    }
    return ok([])
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

async function ouvrirPanneau() {
  simulerBackend()
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/sessions/5'] })} />)
  fireEvent.click(await screen.findByRole('tab', { name: 'Documents' }))
  fireEvent.click(screen.getByRole('button', { name: '+ Ajouter un document' }))
  const panneau = await screen.findByRole('dialog', { name: 'Ajouter un envoi' })
  await within(panneau).findByRole('heading', { name: /Quoi/ })
  return panneau
}
const etapes = (panneau) => within(panneau).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)
  .concat(within(panneau).queryByRole('group', { name: /Comment/ }) ? ['4Comment ?'] : [])
const choisir = (panneau, nom) => fireEvent.click(within(panneau).getByRole('button', { name: new RegExp(nom) }))
const champElement = (panneau) => within(panneau).getByRole('searchbox', { name: /Rechercher un document/ })
const listeElements = (panneau) => within(panneau).queryByRole('list', { name: /Bibliothèque/ })
// Étape 1 : taper dans la recherche, puis choisir l'élément proposé
function chercherEtChoisir(panneau, texte, nom) {
  fireEvent.change(champElement(panneau), { target: { value: texte } })
  choisir(panneau, nom)
}
const envois = () => fetch.mock.calls.filter(([u, o]) => u.endsWith('/envois/') && o?.method === 'POST')

async function remplirJusquaQuand(panneau) {
  chercherEtChoisir(panneau, 'convoc', '^Convocation')
  fireEvent.click(within(panneau).getByRole('checkbox', { name: 'Apprenants 2' }))
  fireEvent.click(within(within(panneau).getByRole('list', { name: 'Apprenants' })).getAllByRole('checkbox')[0]) // Sophie
}

describe('Panneau « Ajouter un envoi » (SCRUM-170)', () => {
  it('CA1 : « + Ajouter un document » ouvre le panneau, seule l’étape 1 est visible', async () => {
    const panneau = await ouvrirPanneau()
    expect(within(panneau).getByText('Excel avancé · du 03/12/2026 au 05/12/2026')).toBeTruthy() // nom et dates de la session
    expect(etapes(panneau)).toEqual(['1Quoi ?'])
    expect(within(panneau).getByRole('button', { name: 'Choisir dans mes modèles' }).disabled).toBe(false) // actif depuis SCRUM-171
    expect(within(panneau).getByRole('button', { name: 'Importer un document' }).disabled).toBe(false) // actif depuis SCRUM-205
    expect(within(panneau).getByText('La recherche s’effectue dans votre Bibliothèque.')).toBeTruthy()
  })

  it('étape 1 : la liste ne s’affiche qu’à partir d’un caractère tapé et disparaît quand le champ est vidé', async () => {
    const panneau = await ouvrirPanneau()
    expect(listeElements(panneau)).toBeNull() // pas à l'ouverture
    fireEvent.focus(champElement(panneau))
    fireEvent.click(champElement(panneau))
    expect(listeElements(panneau)).toBeNull() // ni au clic dans le champ
    fireEvent.change(champElement(panneau), { target: { value: 'a' } })
    // SCRUM-284 : onglet Documents : seulement les documents dont le nom correspond (ni questionnaire ni quiz)
    expect(within(listeElements(panneau)).getAllByRole('button').map((b) => b.textContent))
      .toEqual(['Programme de la formationDocument', 'ConvocationDocument'])
    fireEvent.change(champElement(panneau), { target: { value: 'satis' } })
    expect(screen.getByText('Aucun document ne correspond.')).toBeTruthy()
    fireEvent.change(champElement(panneau), { target: { value: 'quiz' } }) // SCRUM-278 : plus de quiz hors de l'onglet Quiz
    expect(screen.getByText('Aucun document ne correspond.')).toBeTruthy()
    fireEvent.change(champElement(panneau), { target: { value: 'prog' } })
    expect(within(listeElements(panneau)).getAllByRole('button').map((b) => b.textContent)).toEqual(['Programme de la formationDocument'])
    fireEvent.change(champElement(panneau), { target: { value: '   ' } })
    expect(listeElements(panneau)).toBeNull()
    fireEvent.change(champElement(panneau), { target: { value: '' } })
    expect(listeElements(panneau)).toBeNull()
  })

  it('CA2 : un document choisi -> étape 2 visible, un second élément s’ajoute au même envoi, chacun retirable', async () => {
    const panneau = await ouvrirPanneau()
    fireEvent.change(champElement(panneau), { target: { value: 'convoc' } })
    expect(within(listeElements(panneau)).getAllByRole('button')).toHaveLength(1)
    choisir(panneau, '^Convocation')
    expect(etapes(panneau)).toEqual(['1Quoi ?', '2À qui ?'])
    fireEvent.click(within(panneau).getByRole('button', { name: '+ Ajouter un autre document' }))
    expect(listeElements(panneau)).toBeNull()
    // Convocation déjà choisie : plus proposée
    fireEvent.change(champElement(panneau), { target: { value: 'o' } })
    expect(within(listeElements(panneau)).queryByRole('button', { name: /^Convocation/ })).toBeNull()
    chercherEtChoisir(panneau, 'prog', '^Programme de')
    const choisis = within(panneau).getByRole('list', { name: 'Documents et questionnaires choisis' })
    expect(within(choisis).getAllByRole('listitem').map((l) => l.textContent)).toEqual(['ConvocationDocument', 'Programme de la formationDocument'])
    fireEvent.click(within(panneau).getByRole('button', { name: 'Retirer Convocation' }))
    fireEvent.click(within(panneau).getByRole('button', { name: 'Retirer Programme de la formation' }))
    expect(etapes(panneau)).toEqual(['1Quoi ?'])
  })

  it('CA3 : « Apprenants » coché -> recherche et apprenants de la session, puis étape 3 dès un destinataire', async () => {
    const panneau = await ouvrirPanneau()
    chercherEtChoisir(panneau, 'convoc', '^Convocation')
    // Nombre d'inscrits de la session à côté de chaque case
    for (const c of ['Entreprises 1', 'Apprenants 2', 'Formateurs 1']) expect(within(panneau).getByRole('checkbox', { name: c }).checked).toBe(false)
    fireEvent.click(within(panneau).getByRole('checkbox', { name: 'Apprenants 2' }))
    const liste = within(panneau).getByRole('list', { name: 'Apprenants' })
    expect(within(liste).getAllByRole('listitem').map((l) => l.querySelector('b').textContent)).toEqual(['Sophie Leroy', 'Thomas Petit'])
    fireEvent.change(within(panneau).getByRole('searchbox', { name: 'Rechercher : Apprenants' }), { target: { value: 'sophie' } })
    expect(within(liste).getAllByRole('listitem')).toHaveLength(1)
    expect(etapes(panneau)).toEqual(['1Quoi ?', '2À qui ?'])
    fireEvent.click(within(liste).getByRole('checkbox'))
    expect(etapes(panneau)).toEqual(['1Quoi ?', '2À qui ?', '3Quand ?'])
    // Heure par défaut 09:00, date vide
    expect(within(panneau).getByLabelText('Heure').value).toBe('09:00')
    expect(within(panneau).getByLabelText('Date').value).toBe('')
  })

  it('« Tout sélectionner » coche puis décoche toute la liste ; décocher la catégorie retire ses destinataires', async () => {
    const panneau = await ouvrirPanneau()
    chercherEtChoisir(panneau, 'convoc', '^Convocation')
    fireEvent.click(within(panneau).getByRole('checkbox', { name: 'Formateurs 1' }))
    fireEvent.click(within(panneau).getByRole('checkbox', { name: 'Entreprises 1' }))
    const tout = within(within(panneau).getByRole('list', { name: 'Entreprises' }).parentElement).getByRole('checkbox', { name: 'Tout sélectionner' })
    fireEvent.click(tout)
    expect(within(within(panneau).getByRole('list', { name: 'Entreprises' })).getByRole('checkbox').checked).toBe(true)
    expect(etapes(panneau)).toContain('3Quand ?')
    fireEvent.click(tout)
    expect(etapes(panneau)).not.toContain('3Quand ?')
    fireEvent.click(tout)
    fireEvent.click(within(panneau).getByRole('checkbox', { name: 'Entreprises 1' }))
    expect(within(panneau).queryByRole('list', { name: 'Entreprises' })).toBeNull()
    expect(etapes(panneau)).not.toContain('3Quand ?')
  })

  it('CA4 : destinataire sans adresse e-mail signalé, « Programmer » n’enregistre rien ; décoché -> l’envoi est programmé', async () => {
    const panneau = await ouvrirPanneau()
    await remplirJusquaQuand(panneau)
    const liste = within(panneau).getByRole('list', { name: 'Apprenants' })
    expect(within(liste).getByText('Sans adresse e-mail')).toBeTruthy()
    const thomas = within(liste).getAllByRole('checkbox')[1]
    fireEvent.click(thomas)
    expect(within(panneau).getByRole('alert').textContent)
      .toBe('1 destinataire n’a pas d’adresse e-mail : Thomas Petit. Ajoutez son adresse ou décochez-le pour programmer l’envoi.')
    choisir(panneau, '^Veille')
    for (const mode of ['Automatique', 'Me le rappeler']) {
      fireEvent.click(within(panneau).getByRole('radio', { name: mode }))
      fireEvent.click(within(panneau).getByRole('button', { name: 'Programmer' }))
      expect(envois()).toHaveLength(0)
    }
    fireEvent.click(thomas)
    expect(within(panneau).queryByRole('alert')).toBeNull()
    fireEvent.click(within(panneau).getByRole('button', { name: 'Programmer' }))
    await waitFor(() => expect(envois()).toHaveLength(1))
  })

  it('CA5 : « Veille » remplit la date à la veille du début de la session, étape 4 visible sans choix coché', async () => {
    const panneau = await ouvrirPanneau()
    await remplirJusquaQuand(panneau)
    expect(within(panneau).queryByRole('group', { name: /Comment/ })).toBeNull()
    choisir(panneau, '^Veille')
    expect(within(panneau).getByLabelText('Date').value).toBe('2026-12-02')
    const comment = within(panneau).getByRole('group', { name: /Comment/ })
    expect(within(comment).getAllByRole('radio').map((r) => r.checked)).toEqual([false, false])
  })

  it('CA6 : « Programmer » enregistre l’envoi avec tous ses éléments, ferme le panneau et confirme', async () => {
    const panneau = await ouvrirPanneau()
    await remplirJusquaQuand(panneau)
    fireEvent.click(within(panneau).getByRole('button', { name: '+ Ajouter un autre document' }))
    chercherEtChoisir(panneau, 'prog', '^Programme de')
    choisir(panneau, '^1er jour')
    fireEvent.change(within(panneau).getByLabelText('Heure'), { target: { value: '14:30' } })
    fireEvent.click(within(panneau).getByRole('radio', { name: 'Me le rappeler' }))
    fireEvent.click(within(panneau).getByRole('button', { name: 'Programmer' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Ajouter un envoi' })).toBeNull())
    expect(JSON.parse(envois()[0][1].body)).toEqual({
      elements: [{ type: 'DOCUMENT', reference: 'CONVOCATION' }, { type: 'DOCUMENT', reference: 'PROGRAMME' }],
      destinataires: [{ categorie: 'APPRENANT', id: 11 }],
      date: '2026-12-03', heure: '14:30', mode: 'RAPPEL',
    })
    expect(screen.getByRole('status').textContent).toContain('2 éléments programmés le 03/12/2026 à 14:30 (rappel).')
  })

  it('CA6 : étape incomplète -> rien n’est enregistré ; « Annuler » ferme sans enregistrer', async () => {
    const panneau = await ouvrirPanneau()
    fireEvent.click(within(panneau).getByRole('button', { name: 'Programmer' }))
    expect(within(panneau).getByRole('alert').textContent).toBe('Complétez les 4 étapes avant de programmer l’envoi.')
    await remplirJusquaQuand(panneau)
    choisir(panneau, '^Veille')
    fireEvent.click(within(panneau).getByRole('button', { name: 'Programmer' })) // pas de mode choisi
    expect(envois()).toHaveLength(0)
    fireEvent.click(within(panneau).getByRole('button', { name: 'Annuler' }))
    expect(screen.queryByRole('dialog', { name: 'Ajouter un envoi' })).toBeNull()
    expect(envois()).toHaveLength(0)
  })

  it('refus du serveur : son message s’affiche et le panneau reste ouvert', async () => {
    const panneau = await ouvrirPanneau()
    fetch.mockImplementationOnce(async () => ok({ code: 'DESTINATAIRE_INTROUVABLE', detail: 'Un destinataire choisi n’est pas inscrit à cette session.' }, 400))
    await remplirJusquaQuand(panneau)
    choisir(panneau, '^Veille')
    fireEvent.click(within(panneau).getByRole('radio', { name: 'Automatique' }))
    fireEvent.click(within(panneau).getByRole('button', { name: 'Programmer' }))
    expect(await within(panneau).findByText('Un destinataire choisi n’est pas inscrit à cette session.')).toBeTruthy()
  })

  it('date et heure passées : suggestion passée désactivée, message sous les champs, rien n’est enregistré (tous modes)', async () => {
    vi.setSystemTime(new Date('2026-12-02T11:00:00+01:00')) // veille de la session, 11:00 à Paris
    const panneau = await ouvrirPanneau()
    await remplirJusquaQuand(panneau)
    expect(within(panneau).getByRole('button', { name: '1 mois avant' }).disabled).toBe(true)
    expect(within(panneau).getByRole('button', { name: '1 semaine avant' }).disabled).toBe(true)
    expect(within(panneau).getByRole('button', { name: 'Veille' }).disabled).toBe(false) // le jour même n'est pas passé
    choisir(panneau, '^Veille') // 02/12 à 09:00 : déjà passé
    expect(within(panneau).getByText('La date et l’heure de l’envoi doivent être à venir.')).toBeTruthy()
    for (const mode of ['Automatique', 'Me le rappeler']) {
      fireEvent.click(within(panneau).getByRole('radio', { name: mode }))
      fireEvent.click(within(panneau).getByRole('button', { name: 'Programmer' }))
    }
    expect(envois()).toHaveLength(0)
    fireEvent.change(within(panneau).getByLabelText('Heure'), { target: { value: '11:30' } })
    expect(within(panneau).queryByText('La date et l’heure de l’envoi doivent être à venir.')).toBeNull()
    fireEvent.click(within(panneau).getByRole('button', { name: 'Programmer' }))
    await waitFor(() => expect(envois()).toHaveLength(1))
  })
})
