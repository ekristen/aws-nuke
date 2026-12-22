---
generated: true
---

# ContinuumSupplyChainPolicy


## Resource

```text
ContinuumSupplyChainPolicy
```

## Properties


- `ARN`: The ARN of the policy
- `CreatedAt`: The time that the policy was created
- `ID`: The ID of the policy
- `ManagedBy`: The AWS service that manages the policy, for a service-managed policy
- `Name`: The name of the policy
- `PolicyType`: Who manages the policy (CUSTOMER_MANAGED or SERVICE_MANAGED)
- `UpdatedAt`: The time that the policy was last updated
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

