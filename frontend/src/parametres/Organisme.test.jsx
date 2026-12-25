import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { erreursSection, etatTuile } from './serviceOrganisme'

// SCRUM-304 « Identité du centre, contacts et conditions de vente » : rubriques de la page Paramètres ;
// GET / PUT /organisme/parametres/ et GET /organisme/parametres/etat/ simulés
const PARAMETRES = {
  identite: { siret: '12345678900012', raison_sociale: 'Cap Compétences', adresse: '12 rue des Lilas, Paris',
    numero_declaration_activite: '', region_nda: '', ville_signature: '' },
  contacts: { representant_legal: 'Camille Martin', fonction_representant: '', email_contact: '', telephone: '',
    referent_handicap: '', contact_stagiaires: '', contact_assistance_technique: '' },
  conditions_vente: { delai_annulation: '', montant_dedit: '', conditions_abandon: '', mediateur_consommation: '', ville_tribunal: '' },
  etat: { pourcentage: 27, manquants: { identite: 3, contacts: 5, conditions_vente: 3 } },
}
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })

function simuler({ parametres = PARAMETRES, enregistrement = (corps) => ok({ ...parametres, [corps.section]: corps.valeurs,
  etat: { pourcentage: 100, manquants: { identite: 0, contacts: 0, conditions_vente: 0 } } }), etat = parametres.etat } = {}) {
  const fetchMock = vi.fn(async (url, options = {}) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr', role: 'GESTIONNAIRE' })
    if (url.endsWith('/organisme/parametres/etat/')) return ok(etat)
    if (url.endsWith('/organisme/parametres/')) return options.method === 'PUT' ? enregistrement(JSON.parse(options.body)) : ok(parametres)
    if (url.endsWith('/organisme/facturation/etat/')) return ok({ complet: true })
    return ok([])
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

async function ouvrir(rubrique, options) {
  const fetchMock = simuler(options)
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [`/parametres/${rubrique}`] })} />)
  await screen.findByRole('button', { name: 'Enregistrer' })
  return fetchMock
}
const appelsPut = (fetchMock) => fetchMock.mock.calls.filter(([, o]) => o?.method === 'PUT')
const champ = (libelle) => screen.getByLabelText(libelle)
const enregistrer = () => fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))

describe('Identité du centre (SCRUM-304)', () => {
  it('valeurs lues, SIRET non modifiable, barre de progression, logo « Bientôt »', async () => {
    await ouvrir('identite')
    expect(champ(/^SIRET/).value).toBe('12345678900012')
    expect(champ(/^SIRET/).readOnly).toBe(true)
    expect(screen.getByText('Le SIRET identifie votre centre : pour le changer, contactez le support.')).toBeTruthy()
    expect(champ(/^Raison sociale/).value).toBe('Cap Compétences')
    expect(champ(/^Adresse/).value).toBe('12 rue des Lilas, Paris')
    expect(screen.getByText('Reprises de votre première connexion.')).toBeTruthy()
    expect(screen.getByText('Utilisée dans « Fait à … »')).toBeTruthy()
    const barre = screen.getByRole('progressbar', { name: 'Profil du centre complété à 27 %' })
    expect(barre.getAttribute('aria-valuenow')).toBe('27')
    expect(screen.getByText('Complétez les rubriques marquées d’un point orange pour des documents conformes.')).toBeTruthy()
    const logo = screen.getByRole('region', { name: /^Logo/ })
    expect(within(logo).getByText('Bientôt').className).toBe('nav-badge')
    expect(screen.getByText(/Le dépôt du logo arrive dans une prochaine version\./)).toBeTruthy()
  })

  it('raison sociale vide et NDA de 5 chiffres : messages sous les champs, toast, pas d’envoi', async () => {
    const fetchMock = await ouvrir('identite')
    fireEvent.change(champ(/^Raison sociale/), { target: { value: ' ' } })
    fireEvent.change(champ('N° de déclaration d’activité'), { target: { value: '12345' } })
    enregistrer()
    expect(await screen.findByText('Corrigez les champs en orange')).toBeTruthy()
    expect(screen.getByText('La raison sociale est obligatoire')).toBeTruthy()
    const nda = champ('N° de déclaration d’activité')
    expect(nda.getAttribute('aria-invalid')).toBe('true')
    expect(document.getElementById(nda.getAttribute('aria-describedby')).textContent)
      .toBe('Le N° de déclaration d’activité doit contenir 11 chiffres')
    expect(appelsPut(fetchMock)).toHaveLength(0)
    fireEvent.change(nda, { target: { value: '11 75 12345 67' } })
    expect(nda.getAttribute('aria-invalid')).toBeNull()
  })

  it('enregistrement : section seule (sans SIRET), toast, barre mise à jour ; « Annuler les modifications »', async () => {
    const fetchMock = await ouvrir('identite')
    fireEvent.change(champ('Ville de signature'), { target: { value: ' Lyon ' } })
    enregistrer()
    expect(await screen.findByText('Modifications enregistrées')).toBeTruthy()
    const corps = JSON.parse(appelsPut(fetchMock)[0][1].body)
    expect(corps.section).toBe('identite')
    expect(corps.valeurs).toEqual({ raison_sociale: 'Cap Compétences', adresse: '12 rue des Lilas, Paris', numero_declaration_activite: '',
      region_nda: '', ville_signature: 'Lyon' })
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('100')
    expect(screen.getByText('Tout est complet.')).toBeTruthy()
    fireEvent.change(champ('Ville de signature'), { target: { value: 'Paris' } })
    fireEvent.click(screen.getByRole('button', { name: 'Annuler les modifications' }))
    expect(champ('Ville de signature').value).toBe('Lyon')
    expect(await screen.findByText('Modifications annulées')).toBeTruthy()
  })

  it('erreur du serveur sur un champ : affichée sous le champ ; serveur injoignable : message', async () => {
    await ouvrir('identite', { enregistrement: () => ok({ code: 'DONNEES_INVALIDES',
      erreurs: [{ champ: 'adresse', message: '500 caractères maximum' }] }, 400) })
    enregistrer()
    expect(await screen.findByText('500 caractères maximum')).toBeTruthy()
    expect(screen.getByText('Corrigez les champs en orange')).toBeTruthy()
    cleanup()
    await ouvrir('identite', { enregistrement: () => ok({ code: 'RESERVE_GESTIONNAIRE', detail: 'Réservé au gestionnaire.' }, 403) })
    enregistrer()
    expect((await screen.findByRole('alert')).textContent).toBe('Réservé au gestionnaire.')
  })
})

describe('Contacts et référents (SCRUM-304)', () => {
  it('cartes et exemples ; e-mail invalide et représentant vide refusés sans envoi ; corrigés : enregistrés', async () => {
    const fetchMock = await ouvrir('contacts')
    for (const titre of ['Représentant légal', 'Coordonnées du centre', 'Référents']) {
      expect(screen.getByRole('heading', { level: 3, name: titre })).toBeTruthy()
    }
    expect(screen.getByText('Qualiopi demande de les indiquer aux stagiaires (indicateurs 26 et 1).')).toBeTruthy()
    expect(champ('Fonction').placeholder).toBe('ex. Gérant, Présidente')
    expect(champ('Contact des stagiaires').placeholder).toBe('Nom, e-mail ou téléphone')
    expect(champ('Assistance technique (formation à distance)').closest('.par-champ').classList.contains('org-large')).toBe(true)
    fireEvent.change(champ(/^Nom et prénom/), { target: { value: '' } })
    fireEvent.change(champ('E-mail de contact'), { target: { value: 'contact@cap' } })
    enregistrer()
    expect(await screen.findByText('Adresse e-mail invalide')).toBeTruthy()
    expect(screen.getByText('Le nom du représentant légal est obligatoire')).toBeTruthy()
    expect(appelsPut(fetchMock)).toHaveLength(0)
    fireEvent.change(champ(/^Nom et prénom/), { target: { value: 'Camille Martin' } })
    fireEvent.change(champ('E-mail de contact'), { target: { value: 'contact@cap.fr' } })
    fireEvent.change(champ('Référent handicap'), { target: { value: 'Léa Roux' } })
    enregistrer()
    expect(await screen.findByText('Modifications enregistrées')).toBeTruthy()
    expect(JSON.parse(appelsPut(fetchMock)[0][1].body)).toMatchObject({ section: 'contacts',
      valeurs: { representant_legal: 'Camille Martin', email_contact: 'contact@cap.fr', referent_handicap: 'Léa Roux' } })
  })
})

describe('Conditions de vente (SCRUM-304)', () => {
  it('cartes « Annulation et abandon » et « Litiges », exemples, enregistrement', async () => {
    const fetchMock = await ouvrir('conditions-de-vente')
    expect(screen.getByText('Obligatoire pour les clients particuliers : un médiateur de la consommation.')).toBeTruthy()
    expect(champ('Délai d’annulation sans frais').placeholder).toBe('ex. 10 jours ouvrés avant le début')
    expect(champ('Montant du dédit').placeholder).toBe('ex. 30 % du prix')
    expect(champ('Médiateur de la consommation').placeholder).toBe('Nom et site du médiateur')
    fireEvent.change(champ('Ville du tribunal compétent'), { target: { value: 'Lyon' } })
    enregistrer()
    await waitFor(() => expect(appelsPut(fetchMock)).toHaveLength(1))
    expect(JSON.parse(appelsPut(fetchMock)[0][1].body)).toMatchObject({ section: 'conditions_vente', valeurs: { ville_tribunal: 'Lyon' } })
  })
})

describe('Tuiles et recherche (SCRUM-304)', () => {
  const tuile = (nom) => screen.getByRole('link', { name: new RegExp(nom) })

  it('« ● n informations à compléter », puis « Modifier → » quand tout est rempli', async () => {
    simuler({ etat: { pourcentage: 80, manquants: { identite: 0, contacts: 2, conditions_vente: 1 } } })
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/parametres'] })} />)
    await waitFor(() => expect(tuile('Contacts et référents').textContent).toContain('● 2 informations à compléter'))
    expect(tuile('Conditions de vente').textContent).toContain('● 1 information à compléter')
    expect(tuile('Identité du centre').textContent).toContain('Modifier →')
    expect(etatTuile(0)).toBeNull()
  })

  it('la recherche « médiateur » fait apparaître la tuile Conditions de vente', async () => {
    simuler()
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/parametres'] })} />)
    await screen.findByRole('link', { name: /Identité du centre/ })
    fireEvent.change(screen.getByRole('searchbox', { name: 'Rechercher un réglage' }), { target: { value: 'médiateur' } })
    expect(screen.getAllByRole('link').filter((l) => l.classList.contains('par-tuile')).map((l) => l.querySelector('.par-tuile-titre').textContent))
      .toEqual(['Conditions de vente'])
  })

  it('contrôles de l’écran : longueur maximale et champs vides facultatifs', () => {
    const champs = [{ nom: 'telephone', max: 3 }, { nom: 'region_nda' }]
    expect(erreursSection(champs, { telephone: '12345', region_nda: '' })).toEqual({ telephone: '3 caractères maximum' })
    expect(erreursSection(champs, { telephone: '', region_nda: '' })).toEqual({})
  })
})
