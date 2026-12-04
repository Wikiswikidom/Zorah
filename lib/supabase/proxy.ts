import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'

const AUTH_REQUIRED_ROUTES = ['/account','/checkout']
const isAuthRequiredRoute=(pathname:string)=>AUTH_REQUIRED_ROUTES.some(route=>pathname===route||pathname.startsWith(`${route}/`))

export async function updateSession(request:NextRequest){
 let response=NextResponse.next({request})
 const url=process.env.NEXT_PUBLIC_SUPABASE_URL
 const key=process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
 if(!url||!key)return response
 const supabase=createServerClient(url,key,{cookies:{getAll(){return request.cookies.getAll()},setAll(cookiesToSet,headers){cookiesToSet.forEach(({name,value})=>request.cookies.set(name,value));response=NextResponse.next({request});cookiesToSet.forEach(({name,value,options})=>response.cookies.set(name,value,options));Object.entries(headers).forEach(([name,value])=>response.headers.set(name,value))}}})
 const{data:claimsData}=await supabase.auth.getClaims()
 const isAuthenticated=Boolean(claimsData?.claims)
 const pathname=request.nextUrl.pathname

 // The brand homepage and landing pages are public for every visitor.
 // Authentication remains enforced on protected customer routes below.
 // Signed-in customers can open /shop through the normal storefront navigation.
 if(!isAuthenticated&&isAuthRequiredRoute(pathname)){const next=`${pathname}${request.nextUrl.search}`;return NextResponse.redirect(new URL(`/login?next=${encodeURIComponent(next)}`,request.url))}
 return response
}
