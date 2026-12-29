# Put Tatah online (all from your phone, in Chrome)

Steps 1 and 2 (database and keys) are already done.

3. **GitHub** (github.com): create a repository, then "Add file > Upload files". Upload `index.html`, `styles.css`, `app.js` and `config.js`.
4. **Vercel** (vercel.com): sign in with GitHub, import the repository, tap Deploy. You get your web address.
5. Back in Supabase, go to Authentication > URL Configuration and set **Site URL** to that address.
6. Sign up in Tatah. To make yourself moderator, run this in SQL Editor with your username:
   `update public.profiles set is_mod = true where username = 'yourname';`

Note: Supabase's built-in email sender is only for testing and is heavily limited. Before inviting people, add your own email service (custom SMTP) in Supabase.
