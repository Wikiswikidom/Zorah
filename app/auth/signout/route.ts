import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { revalidatePath } from 'next/cache'

export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const { error } = await supabase.auth.signOut()
  if (error) {
    console.error('Supabase sign-out failed.', error)
    return NextResponse.redirect(new URL('/login?error=signout', request.url), { status: 303 })
  }
  revalidatePath('/', 'layout')
  return NextResponse.redirect(new URL('/landing', request.url), { status: 303 })
}

// Compatibility for old bookmarks: GET never mutates authentication state.
export async function GET(request: Request) {
  return NextResponse.redirect(new URL('/login', request.url), { status: 303 })
}
