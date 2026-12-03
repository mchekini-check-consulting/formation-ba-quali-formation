import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { DocumentModele } from './DocumentModele'
import { basculerSignataire, estSignable, reglageInitial, zonesSignature } from './signature/reglesSignature'

// SCRUM-249 « Ajouter la signature en bas d'un modèle dans la Bibliothèque » : carte « Signature électronique » de
// l'éditeur d'un document type, zones en bas du document, champ `signature` envoyé avec « Enregistrer ».
// GET /modeles/<type>, PUT /modeles/<type>, GET /yousign/ simulés
const CONTENU = '<h1>CONVENTION DE FORMATION PROFESSIONNELLE</h1><p>Entre {{org_nom}} et {{client_nom}}.</p>'
const VARIABLES = [{ code: 'org_nom', libelle: 'Nom de l’organisme' }, { code: 'client_nom', libelle: 'Nom du client' }]
const CATALOGUE = [
  { code: 'org_nom', libelle: 'Nom de l’organisme', categorie: 'Organisme', exemple: 'FormaTech' },
  { code: 'org_representant', libelle: 'Représentant légal', categorie: 'Organisme', exemple: 'Marie Leroy' },
  { code: 'client_signataire', libelle: 'Signataire du client', categorie: 'Client', exemple: 'Julie Roux' },
]
const SIGNEE = { signataires: ['entreprise', 'organisme'], ordre: 'ordonne', verification: 'sms', expiration_jours: 30,
  relance_jours: 0 }
const BLOC = '<div class="sigz" data-signataires="entreprise,organisme" data-ordre="ordonne"><p class="sigz-h">x</p></div>'
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })

function simulerBackend({ type = 'CONVENTION', signature = null, contenu = CONTENU, yousign = { connecte: true, environnement: 'Sandbox' } } = {}) {
  const fetchMock = vi.fn(async (url, options = {}) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/yousign/')) return yousign ? ok(yousign) : ok({ code: 'ERREUR' }, 500)
    if (url.endsWith('/variables/')) return ok(CATALOGUE)
    if (options.method === 'PUT') {
      const corps = JSON.parse(options.body)
      return ok({ type, nom: 'Convention de formation', statut: 'PERSONNALISE', contenu: corps.contenu, variables: VARIABLES,
        signature: corps.signature ?? null, formations_avec_leur_modele: [] })
    }
    if (url.includes('/modeles/')) {
      return ok({ type, nom: type === 'CONVENTION' ? 'Convention de formation' : 'Convocation', statut: 'PERSONNALISE',
        contenu, variables: VARIABLES, signature })
    }
    return ok([])
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
beforeAll(() => {
  const vide = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] })
  Range.prototype.getClientRects ??= vide
  Range.prototype.getBoundingClientRect ??= () => new DOMRect()
})

async function ouvrir(type = 'convention', nom = 'Convention de formation') {
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [`/bibliotheque/documents-types/${type}`] })} />)
  return screen.findByRole('textbox', { name: nom })
}
const carte = () => screen.getByRole('region', { name: 'Signature électronique' })
const caseSignataire = (nom) => within(carte()).getByRole('checkbox', { name: new RegExp(nom) })
const zones = (document) => [...document.querySelectorAll('.doc-sgb')].map((z) => z.querySelector('.doc-sgt').textContent)
const titreZones = (document) => document.querySelector('.doc-sigz-h')?.textContent
const puts = (fetchMock) => fetchMock.mock.calls.filter(([, o]) => o?.method === 'PUT').map(([, o]) => JSON.parse(o.body))

describe('Signature en bas d’un document type (SCRUM-249)', () => {
  it('CA1 : la carte est sur la convention, au-dessus de « Variables », avec l’état de Yousign', async () => {
    simulerBackend()
    await ouvrir()
    const panneau = screen.getByRole('complementary', { name: 'Variables' })
    const titres = within(panneau).getAllByRole('heading', { level: 2 }).map((h) => h.textContent)
    expect(titres.indexOf('Signature électronique')).toBeLessThan(titres.indexOf('Variables'))
    expect(await within(carte()).findByText(/Yousign connecté · sandbox \(test\)/)).toBeTruthy()
    // Cases dans l'ordre ; convention : entreprise et organisme cochés par défaut
    expect(within(carte()).getAllByRole('checkbox').map((c) => [c.closest('label').querySelector('b').firstChild.textContent, c.checked]))
      .toEqual([['L’entreprise cliente', true], ['L’apprenant', false], ['Le formateur', false], ['L’organisme', true]])
  })

  it('CA1 : pas de carte sur la convocation', async () => {
    simulerBackend({ type: 'CONVOCATION' })
    await ouvrir('convocation', 'Convocation')
    expect(screen.queryByRole('region', { name: 'Signature électronique' })).toBeNull()
  })

  it('Yousign pas encore connecté : message et lien vers Paramètres', async () => {
    simulerBackend({ yousign: { connecte: false } })
    await ouvrir()
    expect(await within(carte()).findByText(/Yousign n’est pas encore connecté/)).toBeTruthy()
    expect(within(carte()).getByRole('link', { name: 'Paramètres' }).getAttribute('href')).toBe('/parametres')
  })

  it('Yousign illisible : affiché comme non connecté', async () => {
    simulerBackend({ yousign: null })
    await ouvrir()
    expect(await within(carte()).findByText(/Yousign n’est pas encore connecté/)).toBeTruthy()
  })

  it('CA2 et CA3 : deux zones sans numéro en bas du document ; « Dans l’ordre des numéros » : numérotées 1 et 2', async () => {
    simulerBackend()
    const document = await ouvrir()
    expect(within(carte()).getByRole('radio', { name: /Peu importe l’ordre/ }).checked).toBe(true)
    fireEvent.click(within(carte()).getByRole('button', { name: 'Ajouter la signature en bas du document' }))
    expect(await screen.findByText('Signature ajoutée en bas du document. Pensez à enregistrer.')).toBeTruthy()
    expect(zones(document)).toEqual(['Pour l’entreprise', 'Pour l’organisme'])
    expect(titreZones(document)).toBe('Signatures électroniques · Yousign · dans n’importe quel ordre')
    expect(document.lastElementChild.className).toBe('doc-sigz') // tout en bas
    fireEvent.click(within(carte()).getByRole('radio', { name: /Dans l’ordre des numéros/ }))
    expect(zones(document)).toEqual(['1. Pour l’entreprise', '2. Pour l’organisme'])
    expect(titreZones(document)).toBe('Signatures électroniques · Yousign · dans l’ordre des numéros')
    // Zone de l'organisme : variables en étiquettes
    expect(document.querySelectorAll('.doc-sgb')[1].textContent).toContain('Représentant légal')
  })

  it('CA4 : cocher L’apprenant ajoute une 3e zone ; tout décocher : « Gardez au moins une personne qui signe. »', async () => {
    simulerBackend()
    const document = await ouvrir()
    fireEvent.click(within(carte()).getByRole('button', { name: 'Ajouter la signature en bas du document' }))
    fireEvent.click(caseSignataire('L’apprenant'))
    expect(zones(document)).toEqual(['Pour l’entreprise', 'Le stagiaire', 'Pour l’organisme'])
    fireEvent.click(caseSignataire('L’entreprise cliente'))
    fireEvent.click(caseSignataire('L’apprenant'))
    expect(zones(document)).toEqual(['Pour l’organisme'])
    expect(titreZones(document)).toBe('Signatures électroniques · Yousign')
    expect(within(carte()).queryByRole('radio')).toBeNull() // une seule personne : pas d'ordre
    fireEvent.click(caseSignataire('L’organisme'))
    expect(await screen.findByText('Gardez au moins une personne qui signe.')).toBeTruthy()
    expect(caseSignataire('L’organisme').checked).toBe(true)
    expect(zones(document)).toEqual(['Pour l’organisme'])
  })

  it('CA5 : « Sans code » affiche l’avertissement ; paramètres par défaut', async () => {
    simulerBackend()
    await ouvrir()
    expect(within(carte()).queryByRole('combobox')).toBeNull() // paramètres visibles une fois les zones ajoutées
    fireEvent.click(within(carte()).getByRole('button', { name: 'Ajouter la signature en bas du document' }))
    const verification = within(carte()).getByRole('combobox', { name: 'Vérification du signataire' })
    expect(verification.value).toBe('email')
    expect(within(carte()).getByRole('combobox', { name: 'Expire après' }).value).toBe('14')
    expect(within(carte()).getByRole('combobox', { name: 'Relance automatique' }).value).toBe('3')
    expect(within(carte()).getByText('Ces réglages sont repris à chaque envoi et restent modifiables au moment d’envoyer.')).toBeTruthy()
    fireEvent.change(verification, { target: { value: 'aucune' } })
    expect(within(carte()).getByRole('alert').textContent).toBe('Sans code, la preuve de signature est plus faible.')
  })

  it('CA6 : « Retirer la signature » : les zones disparaissent du document', async () => {
    simulerBackend()
    const document = await ouvrir()
    fireEvent.click(within(carte()).getByRole('button', { name: 'Ajouter la signature en bas du document' }))
    fireEvent.click(within(carte()).getByRole('button', { name: 'Retirer la signature' }))
    expect(zones(document)).toEqual([])
    expect(document.querySelector('.doc-sigz')).toBeNull()
    expect(await screen.findByText('Signature retirée du document.')).toBeTruthy()
    expect(within(carte()).getByRole('button', { name: 'Ajouter la signature en bas du document' })).toBeTruthy()
  })

  it('CA7 : « Enregistrer » envoie le bloc et les réglages ; sans zones : signature null', async () => {
    const fetchMock = simulerBackend()
    await ouvrir()
    fireEvent.click(within(carte()).getByRole('button', { name: 'Ajouter la signature en bas du document' }))
    fireEvent.click(within(carte()).getByRole('radio', { name: /Dans l’ordre des numéros/ }))
    fireEvent.change(within(carte()).getByRole('combobox', { name: 'Expire après' }), { target: { value: '30' } })
    fireEvent.change(within(carte()).getByRole('combobox', { name: 'Relance automatique' }), { target: { value: '0' } })
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
    await waitFor(() => expect(puts(fetchMock)).toHaveLength(1))
    const [corps] = puts(fetchMock)
    expect(corps.signature).toEqual({ signataires: ['entreprise', 'organisme'], ordre: 'ordonne', verification: 'email',
      expiration_jours: 30, relance_jours: 0 })
    expect(corps.contenu).toContain('<div class="sigz" data-signataires="entreprise,organisme" data-ordre="ordonne">')
    expect(corps.contenu).toContain('{{org_representant}}')
    fireEvent.click(within(carte()).getByRole('button', { name: 'Retirer la signature' }))
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
    await waitFor(() => expect(puts(fetchMock)).toHaveLength(2))
    expect(puts(fetchMock)[1].signature).toBeNull()
    expect(puts(fetchMock)[1].contenu).not.toContain('sigz')
  })

  it('CA7 : à la réouverture, signataires, ordre, paramètres et zones sont conservés', async () => {
    simulerBackend({ signature: SIGNEE, contenu: CONTENU + BLOC })
    const document = await ouvrir()
    expect(caseSignataire('L’entreprise cliente').checked).toBe(true)
    expect(caseSignataire('L’apprenant').checked).toBe(false)
    expect(within(carte()).getByRole('radio', { name: /Dans l’ordre des numéros/ }).checked).toBe(true)
    expect(within(carte()).getByRole('combobox', { name: 'Vérification du signataire' }).value).toBe('sms')
    expect(within(carte()).getByRole('combobox', { name: 'Expire après' }).value).toBe('30')
    expect(within(carte()).getByRole('combobox', { name: 'Relance automatique' }).value).toBe('0')
    expect(zones(document)).toEqual(['1. Pour l’entreprise', '2. Pour l’organisme'])
  })

  it('RG-M16 : la zone ne se modifie pas dans le texte (ni suppression ni frappe)', async () => {
    simulerBackend({ signature: SIGNEE, contenu: CONTENU + BLOC })
    const document = await ouvrir()
    const editeur = document.editor
    expect(document.querySelector('.doc-sigz').getAttribute('contenteditable')).toBe('false')
    act(() => { editeur.commands.selectAll() })
    act(() => { editeur.commands.deleteSelection() })
    expect(zones(document)).toEqual(['1. Pour l’entreprise', '2. Pour l’organisme'])
    act(() => { editeur.commands.setContent('<p>Tout remplacé</p>') })
    expect(document.querySelector('.doc-sigz')).not.toBeNull()
  })

  it('aperçu avec des données d’exemple : les noms sont remplis dans les zones', async () => {
    simulerBackend()
    await ouvrir()
    fireEvent.click(within(carte()).getByRole('button', { name: 'Ajouter la signature en bas du document' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Aperçu avec des données d’exemple' }))
    const apercu = screen.getByRole('article', { name: 'Convention de formation (aperçu)' })
    expect(apercu.querySelector('.doc-sigz')).not.toBeNull()
    expect(apercu.querySelector('.doc-sigz').textContent).toContain('Marie Leroy')
    expect(apercu.querySelector('.doc-sigz').textContent).toContain('Julie Roux')
  })
})

describe('Liste des documents types (SCRUM-249)', () => {
  it('CA7 : la carte d’un document type avec signature affiche « À signer »', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
      if (url.endsWith('/modeles/')) {
        return ok({ modeles: [
          { type: 'CONVENTION', nom: 'Convention de formation', statut: 'PERSONNALISE', contenu: CONTENU + BLOC, variables: [], signature: SIGNEE },
          { type: 'CONTRAT', nom: 'Contrat de formation', statut: 'ORIGINE', contenu: CONTENU, variables: [], signature: null },
        ] })
      }
      return ok([])
    }))
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/bibliotheque/documents-types'] })} />)
    const convention = await screen.findByRole('article', { name: 'Convention de formation' })
    expect(within(convention).getByText('À signer')).toBeTruthy()
    expect(within(screen.getByRole('article', { name: 'Contrat de formation' })).queryByText('À signer')).toBeNull()
  })
})

describe('Règles de la signature (SCRUM-249)', () => {
  it('documents à signer : les 6 de la fiche ; cases par défaut selon le document', () => {
    expect(['CONVENTION', 'CONTRAT', 'CONTRAT_SOUS_TRAITANCE', 'ATTESTATION_ASSIDUITE', 'ATTESTATION', 'CERTIFICAT']
      .every(estSignable)).toBe(true)
    expect(['CONVOCATION', 'PROGRAMME', 'CGV', 'EMARGEMENT'].some(estSignable)).toBe(false)
    expect(reglageInitial('CONTRAT', null).signataires).toEqual(['apprenant', 'organisme'])
    expect(reglageInitial('CERTIFICAT', null)).toEqual({ signataires: ['organisme'], ordre: 'libre', verification: 'email',
      expiration_jours: 14, relance_jours: 3 })
    expect(reglageInitial('CONVENTION', SIGNEE)).toBe(SIGNEE)
  })

  it('cases dans l’ordre, au moins une personne ; zones numérotées seulement dans l’ordre des numéros', () => {
    expect(basculerSignataire(['organisme'], 'entreprise', true)).toEqual(['entreprise', 'organisme'])
    expect(basculerSignataire(['organisme'], 'organisme', false)).toBeNull()
    expect(zonesSignature(['organisme', 'formateur'], 'ordonne').zones.map((z) => [z.zone, z.numero]))
      .toEqual([['Le formateur', 1], ['Pour l’organisme', 2]])
    expect(zonesSignature(['organisme'], 'ordonne').zones[0].numero).toBeNull()
  })

  it('aperçu d’un document enregistré : zones avec les classes d’affichage', () => {
    render(<DocumentModele contenu={'<div class="sigz"><p class="sigz-h">T</p><div class="sigz-g"><div class="sgb"><p class="sgt">Z</p><p class="sgw">{{org_nom}}</p><p class="sgl">Signature</p></div></div></div>'}
      variables={[{ code: 'org_nom', libelle: 'FormaTech' }]} />)
    const page = screen.getByRole('article')
    expect(['doc-sigz', 'doc-sigz-h', 'doc-sigz-g', 'doc-sgb', 'doc-sgt', 'doc-sgw', 'doc-sgl']
      .every((c) => page.querySelector(`.${c}`))).toBe(true)
    expect(page.querySelector('.doc-sgw').textContent).toBe('FormaTech')
  })
})
