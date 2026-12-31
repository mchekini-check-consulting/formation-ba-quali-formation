import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { routes } from '../App'
import * as service from './service'

// SCRUM-296 : bloc « Reconnaissance et document remis » (formulaire, pop-up « Valider », fiche)
beforeEach(() => service.chargerExemples())
afterEach(cleanup)

async function ouvrir(adresse = '/formations/nouvelle') {
  const router = createMemoryRouter(routes, { initialEntries: [adresse] })
  render(<RouterProvider router={router} />)
  if (adresse.endsWith('/8')) await screen.findByRole('heading', { name: /Business Analyst/ })
  else await screen.findByRole('heading', { name: 'Informations de base' })
  return router
}
const tuile = () => screen.getByRole('button', { name: /^Reconnaissance et document remis :/ })
const ouvrirBloc = () => fireEvent.click(tuile())
const choisir = (nom) => fireEvent.click(screen.getByRole('radio', { name: new RegExp(nom) }))
const champ = (label) => screen.getByLabelText(label, { exact: false })
const saisir = (label, valeur) => fireEvent.change(champ(label), { target: { value: valeur } })
const enregistrer = () => fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
const modalite = (m) => fireEvent.click(screen.getByRole('radio', { name: m }))

describe('Bloc « Reconnaissance et document remis »', () => {
  it('CA1 : type de reconnaissance, nature « Action de formation » cochée et document remis (formation en Présentiel)', async () => {
    await ouvrir()
    expect(tuile().textContent).toContain('À compléter')
    ouvrirBloc()
    expect(screen.getByRole('heading', { name: 'Reconnaissance et document remis' })).toBeTruthy()
    expect(screen.getByRole('radiogroup', { name: /^Type de reconnaissance/ })).toBeTruthy()
    expect(within(screen.getByRole('radiogroup', { name: /^Nature de l'action/ })).getAllByRole('radio')).toHaveLength(4)
    expect(screen.getByRole('radio', { name: /^Action de formation\s*Le cas/ }).checked).toBe(true)
    expect(screen.getByText('Article L6313-1 du Code du travail.')).toBeTruthy()
    expect(screen.getByLabelText('Document remis en fin de formation')).toBeTruthy()
    expect(screen.queryByLabelText('Part à distance', { exact: false })).toBeNull()
    expect(screen.queryByLabelText('Code de la fiche', { exact: false })).toBeNull()
  })

  it('CA2 (RG3, RG7) : RNCP sans code ni certificateur, champs en rouge et bloc toujours à compléter', async () => {
    await ouvrir()
    ouvrirBloc()
    choisir('Certification enregistrée au RNCP')
    expect(champ('Code de la fiche').placeholder).toBe('Ex. RNCP35123')
    expect(champ('Code de la fiche').className).not.toContain('err')
    fireEvent.change(screen.getByLabelText('Document remis en fin de formation'), { target: { value: 'Attestation de réalisation' } })
    enregistrer()
    expect(champ('Code de la fiche').className).toContain('err')
    expect(champ('Certificateur').className).toContain('err')
    expect(screen.getByText('Enregistré. Il reste 2 information(s) à compléter.')).toBeTruthy()
    // La pop-up reste ouverte ; le code est mis en majuscules
    saisir('Code de la fiche', 'rncp35123')
    expect(champ('Code de la fiche').value).toBe('RNCP35123')
    expect(champ('Code de la fiche').className).not.toContain('err')
    expect(screen.getByText('Enregistré. Il reste 1 information(s) à compléter.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Fermer' }))
    expect(tuile().textContent).toContain('À compléter')
  })

  it('RS : exemple « Ex. RS5678 » ; changer de type vide le code et le certificateur (RG3)', async () => {
    await ouvrir()
    ouvrirBloc()
    choisir('Répertoire spécifique')
    expect(champ('Code de la fiche').placeholder).toBe('Ex. RS5678')
    saisir('Code de la fiche', 'RS5678')
    saisir('Certificateur', 'France compétences')
    choisir('Attestation de fin de formation')
    expect(screen.queryByLabelText('Certificateur', { exact: false })).toBeNull()
    choisir('Bloc de compétences')
    expect(champ('Code de la fiche').value).toBe('')
    expect(champ('Certificateur').value).toBe('')
  })

  it('CA3 : « Autre » à préciser', async () => {
    await ouvrir()
    ouvrirBloc()
    choisir('Autre')
    expect(champ('Précisez').placeholder).toBe("Ex. Certificat interne de l'organisme")
    enregistrer()
    expect(champ('Précisez').className).toContain('err')
    expect(screen.getByText('Enregistré. Il reste 2 information(s) à compléter.')).toBeTruthy() // + document remis
  })

  it('CA4 (RG5) : part à distance obligatoire en Mixte, vidée en repassant en Présentiel', async () => {
    await ouvrir()
    modalite('Mixte')
    ouvrirBloc()
    expect(screen.getByText('La formation est en « Mixte » : indiquez la part réalisée à distance.')).toBeTruthy()
    expect(champ('Part à distance').placeholder).toBe('Ex. 3 h sur 7 h, ou 40 %')
    saisir('Part à distance', '3 h sur 7 h')
    fireEvent.click(screen.getByRole('button', { name: 'Fermer' }))
    modalite('Présentiel')
    modalite('Distanciel')
    ouvrirBloc()
    expect(champ('Part à distance').value).toBe('')
  })

  it('CA6 (RG6) : bloc complet, « Enregistrer » ferme la pop-up et la tuile affiche le type choisi', async () => {
    await ouvrir()
    ouvrirBloc()
    choisir('Certificat de qualification professionnelle')
    choisir('Bilan de compétences')
    fireEvent.change(screen.getByLabelText('Document remis en fin de formation'), { target: { value: 'Certificat de réalisation' } })
    enregistrer()
    expect(screen.queryByRole('heading', { name: 'Reconnaissance et document remis' })).toBeNull()
    expect(tuile().getAttribute('aria-label')).toBe('Reconnaissance et document remis : complété')
    expect(tuile().textContent).toContain('Certificat de qualification professionnelle (CQP)')
  })

  it('CA5 (RG8) : la pop-up « Valider » détaille ce qui manque sous le bloc, puis « Valider quand même »', async () => {
    await ouvrir()
    fireEvent.change(champ('Intitulé de la formation'), { target: { value: 'Excel débutant' } })
    fireEvent.change(champ('Durée (en heures)'), { target: { value: '7' } })
    modalite('Mixte')
    ouvrirBloc()
    choisir('Bloc de compétences')
    fireEvent.click(screen.getByRole('button', { name: 'Fermer' }))
    fireEvent.click(screen.getByRole('button', { name: 'Valider' }))
    const lignes = within(await screen.findByRole('dialog')).getAllByRole('listitem').map((li) => li.querySelector('.mi-t').textContent)
    const i = lignes.indexOf('Reconnaissance et document remis')
    expect(lignes.slice(i, i + 4)).toEqual(['Reconnaissance et document remis', 'Code de la fiche (RNCP / RS) non renseigné',
      'Certificateur non renseigné', 'Part à distance non renseignée'])
    fireEvent.click(screen.getByRole('button', { name: 'Valider quand même' }))
    await waitFor(async () => expect((await service.listerFormations()).find((f) => f.title === 'Excel débutant').statut).toBe('incomplete'))
  })
})

describe('Fiche de la formation (RG9)', () => {
  it('affiche le type avec son code et son certificateur, la nature, la part à distance et le document remis', async () => {
    await ouvrir('/formations/8')
    const carte = document.getElementById('s-suivi')
    expect(within(carte).getByRole('heading', { name: 'Reconnaissance et document remis' })).toBeTruthy()
    const lignes = [...carte.querySelectorAll('.dt-row')].map((r) => `${r.querySelector('.dt-k').textContent} : ${r.querySelector('.dt-txt').textContent}`)
    expect(lignes).toEqual([
      'Type de reconnaissance : Certification enregistrée au RNCP – RNCP35123, certificateur : Ministère du Travail',
      "Nature de l'action : Action de formation", 'Part à distance : 14 h sur 35 h (classes virtuelles)',
      'Document remis : Certificat de réalisation'])
    expect(within(carte).getByText('Complet')).toBeTruthy()
  })

  it('« À compléter » et sans part à distance en Présentiel', async () => {
    const [f] = (await service.listerFormations()).filter((x) => x.modalite === 'Présentiel' && x.statut === 'validee')
    await service.enregistrerFormation({ ...f, values: { ...f.values, reconnaissance: '' } }, 'incomplete')
    const router = createMemoryRouter(routes, { initialEntries: [`/formations/${f.id}`] })
    render(<RouterProvider router={router} />)
    await screen.findByRole('heading', { name: f.title })
    const carte = document.getElementById('s-suivi')
    expect(within(carte).getByText('À compléter')).toBeTruthy()
    expect(carte.textContent).not.toContain('Part à distance')
    expect(carte.textContent).not.toContain('Type de reconnaissance')
  })
})
