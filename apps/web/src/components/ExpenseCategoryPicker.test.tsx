import {cleanup,render,screen,waitFor} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {useState} from 'react'
import {afterEach,describe,expect,it,vi} from 'vitest'
import type {CaptureCategory} from '../types'
import {ExpenseCategoryPicker} from './ExpenseCategoryPicker'

const other:CaptureCategory={id:'other',name:'Other',kind:'expense'}
const trip:CaptureCategory={id:'trip',name:'Travel',kind:'expense'}
afterEach(cleanup)
function show(create:(n:string)=>Promise<CaptureCategory>, description='a hotel room'){
 const chosen=vi.fn()
 function Harness(){
   const [categories,setCategories]=useState<CaptureCategory[]>([other]),[value,setValue]=useState('')
   return <ExpenseCategoryPicker categories={categories} value={value} description={description} onChange={n=>{chosen(n);setValue(n)}}
     onCreate={async n=>{const c=await create(n);setCategories(prev=>[...prev,c]);return c}}/>
 }
 render(<Harness/>)
 return chosen
}
describe('expense category picker',()=>{
 it('offers a missing suggestion without creating or choosing it until requested', async()=>{
   const user=userEvent.setup(),create=vi.fn().mockResolvedValue(trip),chosen=show(create)
   expect(screen.getByRole('combobox',{name:'Category'})).toHaveValue('')
   expect(create).not.toHaveBeenCalled();expect(chosen).not.toHaveBeenCalled()
   await user.click(screen.getByRole('button',{name:'Add Travel category'}))
   await waitFor(()=>expect(screen.getByRole('combobox',{name:'Category'})).toHaveValue('Travel'))
   expect(create).toHaveBeenCalledExactlyOnceWith('Travel')
 })
 it('offers custom creation on an unclear purchase, retries on failure and preserves the typed name',async()=>{
   const user=userEvent.setup(),create=vi.fn().mockRejectedValueOnce(new Error('rate limited'))
     .mockResolvedValueOnce({id:'kit',name:'Hobby supplies',kind:'expense'}),chosen=show(create,'unknown')
   const select=screen.getByRole('combobox',{name:'Category'})
   await user.selectOptions(select,screen.getByRole('option',{name:/new category/i}))
   const name=screen.getByRole('textbox',{name:'New category name'})
   await user.type(name,'  Hobby   supplies ')
   await user.keyboard('{Enter}')
   expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t add')
   expect(chosen).not.toHaveBeenCalled()
   expect(name).toHaveValue('  Hobby   supplies ')
   await user.click(screen.getByRole('button',{name:'Use category'}))
   await waitFor(()=>expect(select).toHaveValue('Hobby supplies'))
   expect(create.mock.calls).toEqual([['Hobby supplies'],['Hobby supplies']])
 })
 it('reuses an existing case-insensitive choice without any network request, and cancel does not select',async()=>{
   const user=userEvent.setup(),create=vi.fn(),chosen=show(create)
   const select=screen.getByRole('combobox',{name:'Category'})
   await user.selectOptions(select,screen.getByRole('option',{name:/new category/i}))
   await user.type(screen.getByLabelText('New category name'),'something')
   await user.click(screen.getByRole('button',{name:'Cancel'}))
   expect(chosen).not.toHaveBeenCalled()
   await user.selectOptions(select,screen.getByRole('option',{name:/new category/i}))
   await user.type(screen.getByLabelText('New category name'),' OTHER {Enter}')
   expect(select).toHaveValue('Other')
   expect(create).not.toHaveBeenCalled()
 })
})
