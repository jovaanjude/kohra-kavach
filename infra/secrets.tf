# Signs the tokens that let Fog Theater open ghost connections (SPEC.md §14).
# It lives in the Terraform state and the connect Lambda's environment only.
resource "random_password" "ghost_secret" {
  length  = 48
  special = false
}
