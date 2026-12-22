---
generated: true
---

# ContinuumSupplyChainPolicyException


## Resource

```text
ContinuumSupplyChainPolicyException
```

## Properties


- `ARN`: The ARN of the policy exception
- `CreatedAt`: The time that the policy exception was created
- `ExpiresAt`: The time that the policy exception expires
- `ID`: The ID of the policy exception
- `Name`: The name of the policy exception
- `PolicyARN`: The ARN of the policy that the exception applies to
- `Status`: The status of the policy exception (ACTIVE or EXPIRED)
- `UpdatedAt`: The time that the policy exception was last updated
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

