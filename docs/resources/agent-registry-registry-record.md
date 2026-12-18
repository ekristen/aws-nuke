---
generated: true
---

# AgentRegistryRegistryRecord


## Resource

```text
AgentRegistryRegistryRecord
```

### Alternative Resource

!!! warning - Cloud Control API - Alternative Resource
    This resource conflicts with an alternative resource that can be controlled and used via Cloud Control API. If you
    use this alternative resource, please note that any properties listed on this page may not be valid. You will need
    run the tool to determine what properties are available for the alternative resource via the Cloud Control API.
    Please refer to the documentation for [Cloud Control Resources](../config-cloud-control.md) for more information.

```text
AWS::AgentRegistry::RegistryRecord
```
## Properties


- `ARN`: The ARN of the registry record
- `CreatedAt`: The time that the registry record was created
- `CreatedByAutoDetection`: Whether auto-detection created the registry record
- `ID`: The ID of the registry record
- `Name`: The name of the registry record
- `QuarantineStatus`: The quarantine status of the record's workload, if any
- `RecordType`: The type of the registry record, such as MCP, AGENT or SKILL
- `RecordVersion`: The version of the registry record
- `RegistryID`: The ID of the registry that contains the record
- `RegistryName`: The name of the registry that contains the record
- `Status`: The status of the registry record
- `UpdatedAt`: The time that the registry record was last updated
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

### DependsOn

!!! important - Experimental Feature
    This resource depends on a resource using the experimental feature. This means that the resource will
    only be deleted if all the resources of a particular type are deleted first or reach a terminal state.

- [AgentRegistryAutoDetection](./agent-registry-auto-detection.md)
- [AgentRegistryPublisherAssociation](./agent-registry-publisher-association.md)

