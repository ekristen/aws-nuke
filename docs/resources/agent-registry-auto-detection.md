---
generated: true
---

# AgentRegistryAutoDetection


## Resource

```text
AgentRegistryAutoDetection
```

## Properties


- `CreatedAt`: The time that the registry was created
- `RegistryARN`: The ARN of the registry
- `RegistryID`: The ID of the registry
- `RegistryName`: The name of the registry
- `RegistryStatus`: The status of the registry
- `Scope`: The auto-detection scope (ACCOUNT or ORGANIZATION)
- `Status`: The auto-detection status (ACTIVE or INACTIVE)
- `tag:<key>:`: This resource has tags with property `Tags`. These are key/value pairs that are
	added as their own property with the prefix of `tag:` (e.g. [tag:example: "value"]) 

!!! note - Using Properties
    Properties are what [Filters](../config-filtering.md) are written against in your configuration. You use the property
    names to write filters for what you want to **keep** and omit from the nuke process.

### String Property

The string representation of a resource is generally the value of the Name, ID or ARN field of the resource. Not all
resources support properties. To write a filter against the string representation, simply omit the `property` field in
the filter.

The string value is always what is used in the output of the log format when a resource is identified.

