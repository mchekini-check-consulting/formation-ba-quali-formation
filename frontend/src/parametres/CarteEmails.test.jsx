import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { erreurAdresse, insererEtiquette } from './serviceEmails'

// SCRUM-206 « Paramétrer l'adresse e-mail du centre et le texte des e-mails » : bloc « E-mails » de la page Paramètres ;
// GET et PUT /organisme/emails/ simulés
const STANDARD = {
  objet_email: '[Document] – [Formation]',
  texte_email: 'Bonjour [Prénom],\n\nVous trouverez ci-joint [Documents].\n\nCordialement,\n[Organisme]',
}
const ETIQUETTES = ['[Prénom]', '[Documents]', '[Formation]', '[Début]', '[Fin]', '[Questionnaire]', '[Organisme]']
const PARAMETRES = { email_envoi: '', ...STANDARD, standard: STANDARD, etiquettes: ETIQUETTES }
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })

function simulerBackend({ role = 'GESTIONNAIRE', parametres = PARAMETRES, enregistrement = null, lecture = null, verifications = {} } = {}) {
  const fetchMock = vi.fn(async (url, options = {}) => {
    if (url.endsWith('/emails/verification')) return ok(verifications[JSON.parse(options.body).email] || { erreur: null, suggestion: null })
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr', role, organisme: { id: 1, raison_sociale: 'Cap' } })
    if (url.endsWith('/organisme/emails/') && options.method === 'PUT') {
      return enregistrement ? enregistrement(JSON.parse(options.body)) : ok({ ...PARAMETRES, ...JSON.parse(options.body) })
    }
    if (url.endsWith('/organisme/emails/')) return lecture || ok(parametres)
    if (url.endsWith('/yousign/')) return ok({ connecte: false, environnement: 'Sandbox', adresse_api: '' })
    return ok([])
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

async function afficher(options) {
  const fetchMock = simulerBackend(options)
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/parametres/emails'] })} />)
  const carte = await screen.findByRole('region', { name: 'E-mails' })
  await within(carte).findByLabelText(/Adresse e-mail du centre/)
  return { carte, fetchMock }
}
const appelsPut = (fetchMock) => fetchMock.mock.calls.filter(([, o]) => o?.method === 'PUT')

describe('Paramètres : e-mails du centre (SCRUM-206)', () => {
  it('première ouverture : adresse vide, objet et texte standard, étiquettes (critère 1)', async () => {
    const { carte } = await afficher()
    expect(within(carte).getByLabelText(/Adresse e-mail du centre/).value).toBe('')
    expect(within(carte).getByLabelText('Objet').value).toBe(STANDARD.objet_email)
    expect(within(carte).getByLabelText('Texte de l’e-mail').value).toBe(STANDARD.texte_email)
    expect(within(carte).getAllByRole('button', { name: /^\[/ }).map((b) => b.textContent)).toEqual(ETIQUETTES)
    // SCRUM-303 : rubrique « E-mails » (fil d'Ariane, titre et phrase)
    expect(within(carte).getByRole('heading', { level: 2, name: 'E-mails' })).toBeTruthy()
    expect(within(carte).getByText('L’adresse d’envoi et le message utilisés pour tous vos envois de documents.')).toBeTruthy()
    expect(screen.getByRole('navigation', { name: 'Fil d’Ariane' }).textContent).toBe('← Paramètres›E-mails')
  })

  it('adresse vide ou mal écrite : champ signalé, rien n’est enregistré (critère 2)', async () => {
    const { carte, fetchMock } = await afficher()
    fireEvent.click(within(carte).getByRole('button', { name: 'Enregistrer' }))
    expect(await within(carte).findByText('L’adresse e-mail du centre est obligatoire.')).toBeTruthy()
    const adresse = within(carte).getByLabelText(/Adresse e-mail du centre/)
    expect(adresse.getAttribute('aria-invalid')).toBe('true')
    fireEvent.change(adresse, { target: { value: 'contact@' } })
    expect(adresse.getAttribute('aria-invalid')).toBeNull()
    fireEvent.click(within(carte).getByRole('button', { name: 'Enregistrer' }))
    expect(await within(carte).findByText(/n’est pas au bon format/)).toBeTruthy()
    expect(appelsPut(fetchMock)).toHaveLength(0)
  })

  it('« Enregistrer » envoie l’adresse, l’objet et le texte puis affiche « Paramètres enregistrés. » (critère 4)', async () => {
    const { carte, fetchMock } = await afficher()
    fireEvent.change(within(carte).getByLabelText(/Adresse e-mail du centre/), { target: { value: 'contact@cap.fr' } })
    fireEvent.change(within(carte).getByLabelText('Objet'), { target: { value: 'Vos documents' } })
    fireEvent.click(within(carte).getByRole('button', { name: 'Enregistrer' }))
    expect(await screen.findByText('Paramètres enregistrés.')).toBeTruthy()
    const [[url, options]] = appelsPut(fetchMock)
    expect(url).toMatch(/\/organisme\/emails\/$/)
    expect(JSON.parse(options.body)).toEqual({ email_envoi: 'contact@cap.fr', objet_email: 'Vos documents', texte_email: STANDARD.texte_email })
  })

  it('un clic sur une étiquette l’insère à l’endroit du curseur', async () => {
    const { carte } = await afficher()
    const texte = within(carte).getByLabelText('Texte de l’e-mail')
    texte.setSelectionRange(0, 0)
    fireEvent.click(within(carte).getByRole('button', { name: '[Formation]' }))
    await waitFor(() => expect(texte.value).toBe(`[Formation]${STANDARD.texte_email}`))
    expect(texte.selectionStart).toBe('[Formation]'.length)
  })

  it('« Rétablir le texte d’origine » remet l’objet et le texte standard (critère 5)', async () => {
    const { carte } = await afficher({ parametres: { ...PARAMETRES, email_envoi: 'contact@cap.fr', objet_email: 'Perso', texte_email: 'Mon texte' } })
    expect(within(carte).getByLabelText('Objet').value).toBe('Perso')
    fireEvent.click(within(carte).getByRole('button', { name: 'Rétablir le texte d’origine' }))
    expect(within(carte).getByLabelText('Objet').value).toBe(STANDARD.objet_email)
    expect(within(carte).getByLabelText('Texte de l’e-mail').value).toBe(STANDARD.texte_email)
    expect(within(carte).getByLabelText(/Adresse e-mail du centre/).value).toBe('contact@cap.fr')
  })

  it('erreurs du serveur : sous le champ concerné, sinon en haut du bloc', async () => {
    const refus = () => ok({ code: 'CHAMP_REQUIS', champ: 'texte_email', detail: 'Le texte de l’e-mail est obligatoire.',
      erreurs: [{ champ: 'texte_email', code: 'CHAMP_REQUIS', message: 'Le texte de l’e-mail est obligatoire.' }] }, 400)
    const { carte } = await afficher({ enregistrement: refus })
    fireEvent.change(within(carte).getByLabelText(/Adresse e-mail du centre/), { target: { value: 'contact@cap.fr' } })
    fireEvent.click(within(carte).getByRole('button', { name: 'Enregistrer' }))
    expect(await within(carte).findByText('Le texte de l’e-mail est obligatoire.')).toBeTruthy()
    expect(within(carte).getByLabelText('Texte de l’e-mail').getAttribute('aria-invalid')).toBe('true')
    cleanup()

    const { carte: autre } = await afficher({ enregistrement: () => Promise.reject(new Error('réseau')) })
    fireEvent.change(within(autre).getByLabelText(/Adresse e-mail du centre/), { target: { value: 'contact@cap.fr' } })
    fireEvent.click(within(autre).getByRole('button', { name: 'Enregistrer' }))
    expect((await within(autre).findByRole('alert')).textContent).toMatch(/Le serveur ne répond pas/)
  })

  it('lecture impossible : message dans le bloc', async () => {
    simulerBackend({ lecture: ok({ code: 'ERREUR' }, 500) })
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/parametres/emails'] })} />)
    const carte = await screen.findByRole('region', { name: 'E-mails' })
    expect((await within(carte).findByRole('alert')).textContent).toMatch(/n’ont pas pu être lus/)
  })

  it('bloc masqué pour un compte qui n’est pas gestionnaire du centre', async () => {
    const fetchMock = simulerBackend({ role: 'UTILISATEUR' })
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/parametres/emails'] })} />)
    // SCRUM-303 : l'adresse de la rubrique revient à l'accueil des Paramètres, sans tuile « E-mails »
    expect(await screen.findByRole('searchbox', { name: 'Rechercher un réglage' })).toBeTruthy()
    await waitFor(() => expect(fetchMock.mock.calls.filter(([u]) => u.endsWith('/auth/moi')).length).toBeGreaterThan(0))
    expect(screen.queryByRole('region', { name: 'E-mails' })).toBeNull()
    expect(screen.queryByRole('link', { name: /^E-mails/ })).toBeNull()
    expect(fetchMock.mock.calls.some(([u]) => u.endsWith('/organisme/emails/'))).toBe(false)
  })
})

describe('règles du bloc E-mails', () => {
  it('contrôle de l’adresse', () => {
    expect(erreurAdresse('')).toMatch(/obligatoire/)
    expect(erreurAdresse(undefined)).toMatch(/obligatoire/)
    expect(erreurAdresse('a@b')).toMatch(/bon format/)
    expect(erreurAdresse(' contact@cap.fr ')).toBeNull()
  })

  it('insertion d’une étiquette : à la place de la sélection, sinon à la fin', () => {
    expect(insererEtiquette('Bonjour !', '[Prénom]', 8)).toEqual({ texte: 'Bonjour [Prénom]!', curseur: 16 })
    expect(insererEtiquette('Bonjour X', '[Prénom]', 8, 9)).toEqual({ texte: 'Bonjour [Prénom]', curseur: 16 })
    expect(insererEtiquette('Fin', '[Fin]')).toEqual({ texte: 'Fin[Fin]', curseur: 8 })
  })
})

// SCRUM-200 critère 7 : adresse du centre vérifiée comme celle des fiches (complément SCRUM-208)
describe('Paramètres : vérification du domaine de l’adresse du centre (SCRUM-200 critère 7)', () => {
  const BLOQUE = 'Le domaine « domaine-inexistant.fr » n’existe pas. Vérifiez l’adresse.'

  it('en quittant le champ : message à côté du champ ; suggestion cliquable en cas de faute de frappe', async () => {
    const { carte, fetchMock } = await afficher({ verifications: {
      'contact@domaine-inexistant.fr': { erreur: BLOQUE, suggestion: null },
      'contact@gmial.com': { erreur: null, suggestion: 'contact@gmail.com' },
    } })
    const adresse = within(carte).getByLabelText(/Adresse e-mail du centre/)
    fireEvent.change(adresse, { target: { value: 'contact@domaine-inexistant.fr' } })
    fireEvent.blur(adresse)
    expect(await within(carte).findByText(BLOQUE)).toBeTruthy()
    expect(adresse.getAttribute('aria-invalid')).toBe('true')
    fireEvent.change(adresse, { target: { value: 'contact@gmial.com' } })
    expect(within(carte).queryByText(BLOQUE)).toBeNull()
    fireEvent.blur(adresse)
    fireEvent.click(await within(carte).findByRole('button', { name: 'contact@gmail.com' }))
    expect(adresse.value).toBe('contact@gmail.com')
    expect(appelsPut(fetchMock)).toHaveLength(0)
  })

  it('refus du serveur : message à côté du champ, saisie et ancienne adresse conservées', async () => {
    const refus = () => ok({ code: 'DOMAINE_INEXISTANT', champ: 'email_envoi', detail: BLOQUE,
      erreurs: [{ champ: 'email_envoi', code: 'DOMAINE_INEXISTANT', message: BLOQUE }] }, 400)
    const { carte } = await afficher({ parametres: { ...PARAMETRES, email_envoi: 'contact@cap.fr' }, enregistrement: refus })
    const adresse = within(carte).getByLabelText(/Adresse e-mail du centre/)
    fireEvent.change(adresse, { target: { value: 'contact@domaine-inexistant.fr' } })
    fireEvent.click(within(carte).getByRole('button', { name: 'Enregistrer' }))
    expect(await within(carte).findByText(BLOQUE)).toBeTruthy()
    expect(adresse.value).toBe('contact@domaine-inexistant.fr')
    expect(screen.queryByText('Paramètres enregistrés.')).toBeNull()
  })
})
