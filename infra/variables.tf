variable "region" {
  description = "AWS region for every resource. Mumbai is closest to the expressways."
  type        = string
  default     = "ap-south-1"
}

variable "alert_email" {
  description = "Email address that receives the monthly budget alerts. Set it in terraform.tfvars (gitignored)."
  type        = string

  validation {
    condition     = can(regex("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", var.alert_email))
    error_message = "alert_email must be a valid email address."
  }
}

variable "budget_limit_usd" {
  description = "Monthly cost budget in USD. Alerts fire at 50% and 100% actual, and 100% forecast."
  type        = number
  default     = 5
}

variable "stage" {
  description = "API Gateway WebSocket stage name."
  type        = string
  default     = "prod"
}
