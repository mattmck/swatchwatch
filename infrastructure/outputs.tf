output "resource_group_name" {
  value = azurerm_resource_group.main.name
}

output "function_app_name" {
  value = azurerm_linux_function_app.main.name
}

output "function_app_hostname" {
  value = azurerm_linux_function_app.main.default_hostname
}

output "function_app_flex_name" {
  description = "Flex Consumption Function App (#885); empty while it is off"
  value       = join("", azurerm_function_app_flex_consumption.main[*].name)
}

output "function_app_flex_hostname" {
  description = "Host name of the Flex Consumption Function App; empty while it is off"
  value       = join("", azurerm_function_app_flex_consumption.main[*].default_hostname)
}

output "static_web_app_name" {
  value = azurerm_static_web_app.main.name
}

output "static_web_app_hostname" {
  value = azurerm_static_web_app.main.default_host_name
}

output "postgres_server_name" {
  value = azurerm_postgresql_flexible_server.main.name
}

output "postgres_fqdn" {
  value = azurerm_postgresql_flexible_server.main.fqdn
}

output "postgres_database_name" {
  value = azurerm_postgresql_flexible_server_database.main.name
}

output "storage_account_name" {
  value = azurerm_storage_account.main.name
}

output "connector_raw_container_name" {
  description = "Storage container name for raw connector payload snapshots"
  value       = azurerm_storage_container.connector_raw.name
}

output "speech_service_name" {
  value = azurerm_cognitive_account.speech.name
}

output "speech_service_key" {
  value     = azurerm_cognitive_account.speech.primary_access_key
  sensitive = true
}

output "document_intelligence_name" {
  description = "Azure AI Document Intelligence account name (empty when disabled)"
  value       = try(azurerm_cognitive_account.document_intelligence[0].name, "")
}

output "document_intelligence_endpoint" {
  description = "Azure AI Document Intelligence endpoint URL (empty when disabled)"
  value       = try(azurerm_cognitive_account.document_intelligence[0].endpoint, "")
}

output "openai_account_name" {
  value = try(azurerm_cognitive_account.openai[local.openai_primary_region_key].name, "")
}

output "openai_account_names_by_region" {
  description = "Map of provisioned Azure OpenAI account names by region."
  value = {
    for region, account in azurerm_cognitive_account.openai :
    region => account.name
  }
}

output "openai_endpoints_by_region" {
  description = "Map of provisioned Azure OpenAI endpoints by region."
  value = {
    for region, account in azurerm_cognitive_account.openai :
    region => "https://${account.custom_subdomain_name}.openai.azure.com/"
  }
}

output "openai_regions_provisioned" {
  description = "List of regions where Terraform provisioned or retained Azure OpenAI accounts."
  value       = sort(keys(azurerm_cognitive_account.openai))
}

output "openai_endpoint" {
  value = local.openai_endpoint_value
}

output "openai_hex_deployment_name" {
  value     = local.openai_deployment_name_value
  sensitive = true
}

output "openai_resources_provisioned" {
  value = var.create_openai_resources
}

output "openai_diagnostic_setting_name" {
  value = try(azurerm_monitor_diagnostic_setting.openai[local.openai_primary_region_key].name, "")
}

output "application_insights_name" {
  value = azurerm_application_insights.main.name
}

output "application_insights_connection_string" {
  description = "App Insights connection string; the web build embeds it as NEXT_PUBLIC_APPLICATIONINSIGHTS_CONNECTION_STRING"
  value       = azurerm_application_insights.main.connection_string
  sensitive   = true
}

output "log_analytics_workspace_name" {
  value = azurerm_log_analytics_workspace.main.name
}

# Key Vault and GitHub Actions OIDC configuration
output "key_vault_name" {
  description = "Name of the Key Vault"
  value       = azurerm_key_vault.main.name
}

output "github_client_id" {
  description = "Application (client) ID for GitHub Actions - add to GitHub Secrets as AZURE_CLIENT_ID"
  value       = azuread_application.github_actions.client_id
}

output "github_tenant_id" {
  description = "Azure AD tenant ID - add to GitHub Secrets as AZURE_TENANT_ID"
  value       = data.azurerm_client_config.current.tenant_id
}

output "subscription_id" {
  description = "Azure subscription ID - add to GitHub Secrets as AZURE_SUBSCRIPTION_ID"
  value       = data.azurerm_client_config.current.subscription_id
}

output "redis_hostname" {
  description = "Azure Managed Redis hostname (empty when create_redis = false)"
  value       = try(azurerm_managed_redis.main[0].hostname, "")
}

output "redis_primary_access_key" {
  description = "Azure Managed Redis primary access key (empty when create_redis = false)"
  value       = try(azurerm_managed_redis.main[0].default_database[0].primary_access_key, "")
  sensitive   = true
}

output "backup_vault_name" {
  description = "Azure Backup vault holding the Postgres backups, and the nail-photo backups when nail_photo_vault_backup_enabled is on (empty when backup_vault_enabled resolves to false)"
  value       = try(azurerm_data_protection_backup_vault.main[0].name, "")
}
