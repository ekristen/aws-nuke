package resources

import (
	"context"
	"errors"
	"fmt"
	"testing"

	"github.com/gotidy/ptr"
	"github.com/stretchr/testify/assert"

	agentregistrytypes "github.com/aws/aws-sdk-go-v2/service/agentregistrycontrol/types"
	"github.com/aws/smithy-go"

	liberrors "github.com/ekristen/libnuke/pkg/errors"
	libnuke "github.com/ekristen/libnuke/pkg/nuke"
	"github.com/ekristen/libnuke/pkg/queue"
	"github.com/ekristen/libnuke/pkg/resource"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

// agentRegistryUnsupportedOpts are lister options for a region Agent Registry isn't in.
var agentRegistryUnsupportedOpts = &nuke.ListerOpts{
	Region: &nuke.Region{
		Name: "us-west-1",
	},
	AccountID: testListerOpts.AccountID,
	Logger:    testListerOpts.Logger,
}

// agentRegistryHomeOpts are lister options for the region publishers are listed in.
var agentRegistryHomeOpts = &nuke.ListerOpts{
	Region: &nuke.Region{
		Name: "us-east-1",
	},
	AccountID: testListerOpts.AccountID,
	Logger:    testListerOpts.Logger,
}

// testAgentRegistryErr wraps a service error the way the SDK client returns it.
func testAgentRegistryErr(operation string, err error) error {
	return &smithy.OperationError{
		ServiceID:     "Agent Registry Control",
		OperationName: operation,
		Err:           err,
	}
}

func testAgentRegistryNotFound(operation string) error {
	return testAgentRegistryErr(operation, &agentregistrytypes.ResourceNotFoundException{Message: ptr.String("not found")})
}

func testAgentRegistryConflict(operation string) error {
	return testAgentRegistryErr(operation, &agentregistrytypes.ConflictException{Message: ptr.String("conflict")})
}

func testAgentRegistryAccessDenied(operation string) error {
	return testAgentRegistryErr(operation, &agentregistrytypes.AccessDeniedException{Message: ptr.String("denied")})
}

// testAgentRegistryFailedPass runs libnuke's pass for a Failed item: HandleRemove and then HandleWait, as
// HandleQueue does. The re-list returns listed, so no lister is called.
func testAgentRegistryFailedPass(item *queue.Item, listed ...resource.Resource) {
	n := libnuke.New(&libnuke.Parameters{}, nil, nil)

	n.HandleRemove(context.TODO(), item)
	n.HandleWait(context.TODO(), item, libnuke.ListCache{item.Owner: {item.Type: listed}})
}

func Test_Mock_AgentRegistry_IsSupportedRegion(t *testing.T) {
	ar := &AgentRegistry{}

	// Every region the service is in must be listed, or resources there would be skipped silently.
	supported := []string{
		"us-east-1", "us-east-2", "us-west-2",
		"ap-northeast-1", "ap-southeast-2",
		"ca-central-1",
		"eu-central-1", "eu-west-1", "eu-west-2",
		"us-gov-west-1",
	}
	for _, region := range supported {
		assert.True(t, ar.IsSupportedRegion(region), region)
	}

	unsupported := []string{"us-west-1", "eu-north-1", "eu-west-3", "ap-south-1", "us-gov-east-1", "cn-north-1", ""}
	for _, region := range unsupported {
		assert.False(t, ar.IsSupportedRegion(region), region)
	}
}

func Test_Mock_AgentRegistry_IsPublisherHomeRegion(t *testing.T) {
	ar := &AgentRegistry{}

	// One region per partition, each of them one the service is in.
	for _, region := range []string{"us-east-1", "us-gov-west-1"} {
		assert.True(t, ar.IsPublisherHomeRegion(region), region)
		assert.True(t, ar.IsSupportedRegion(region), region)
	}

	for _, region := range []string{"us-east-2", "us-west-2", "eu-west-1", "cn-north-1", ""} {
		assert.False(t, ar.IsPublisherHomeRegion(region), region)
	}
}

func Test_Mock_AgentRegistry_ListError(t *testing.T) {
	a := assert.New(t)

	unsupported := testAgentRegistryErr("ListRegistries", &agentregistrytypes.ValidationException{
		Message: ptr.String("not supported"),
		Reason:  agentregistrytypes.ValidationExceptionReasonUnsupportedInRegion,
	})

	var skip liberrors.ErrSkipRequest
	a.True(errors.As(agentRegistryListError(unsupported, "us-east-2"), &skip))

	// Any other error, including other validation failures, stays visible.
	others := []error{
		testAgentRegistryAccessDenied("ListRegistries"),
		testAgentRegistryErr("ListRegistries", &agentregistrytypes.ValidationException{
			Message: ptr.String("bad input"),
			Reason:  agentregistrytypes.ValidationExceptionReasonFieldValidationFailed,
		}),
		testAgentRegistryErr("ListRegistries", &agentregistrytypes.ThrottlingException{Message: ptr.String("slow down")}),
	}
	for _, err := range others {
		got := agentRegistryListError(err, "us-east-2")
		a.ErrorIs(got, err)
		a.False(errors.As(got, &skip))
	}
}

func Test_Mock_AgentRegistry_ErrorClassification(t *testing.T) {
	a := assert.New(t)

	a.True(agentRegistryIsNotFound(testAgentRegistryNotFound("GetRegistry")))
	a.False(agentRegistryIsNotFound(testAgentRegistryConflict("GetRegistry")))
	a.False(agentRegistryIsNotFound(nil))

	a.True(agentRegistryIsRejected(testAgentRegistryConflict("DeleteRegistry")))
	a.True(agentRegistryIsRejected(testAgentRegistryErr("DeleteRegistry",
		&agentregistrytypes.ValidationException{Message: ptr.String("invalid state")})))
	a.False(agentRegistryIsRejected(testAgentRegistryAccessDenied("DeleteRegistry")))
	a.False(agentRegistryIsRejected(nil))
}

func Test_Mock_AgentRegistry_ARNParts(t *testing.T) {
	a := assert.New(t)

	recordARN := ptr.String("arn:aws:agent-registry:us-east-2:012345678901:registry/reg-1/record/rec-1")
	a.Equal("012345678901", agentRegistryARNAccount(recordARN))
	a.Equal("us-east-2", agentRegistryARNRegion(recordARN))

	publisherARN := ptr.String("arn:aws:agent-registry::012345678901:publisher/pub-1")
	a.Equal("012345678901", agentRegistryARNAccount(publisherARN))
	a.Equal("", agentRegistryARNRegion(publisherARN))

	a.Equal("", agentRegistryARNAccount(nil))
	a.Equal("", agentRegistryARNRegion(ptr.String("not-an-arn")))

	a.Nil(agentRegistryOptionalString(""))
	a.Equal("x", *agentRegistryOptionalString("x"))
}

func Test_Mock_AgentRegistry_Status(t *testing.T) {
	a := assert.New(t)

	a.Equal("READY", agentRegistryStatus("READY", nil))
	a.Equal("READY", agentRegistryStatus("READY", ptr.String("")))
	a.Equal("DELETE_FAILED (missing permission)", agentRegistryStatus("DELETE_FAILED", ptr.String("missing permission")))
}

func Test_Mock_AgentRegistry_SettledError(t *testing.T) {
	a := assert.New(t)

	removeErr := testAgentRegistryAccessDenied("DeleteRegistry")
	err := agentRegistrySettledError(removeErr, "registry is not being deleted", "READY")
	a.ErrorIs(err, removeErr)
	a.ErrorContains(err, "status is READY")

	err = agentRegistrySettledError(nil, "registry is not being deleted", "READY")
	a.EqualError(err, "registry is not being deleted, status is READY")
}

func Test_Mock_AgentRegistry_RetriesExhausted(t *testing.T) {
	a := assert.New(t)

	retries := &agentRegistryRetries{}
	for range agentRegistryMaxAttempts {
		a.NoError(retries.exhausted("registry deletion"))
		retries.accepted()
	}

	a.EqualError(retries.exhausted("registry deletion"),
		fmt.Sprintf("registry deletion did not complete after %d attempts", agentRegistryMaxAttempts))
}

// A busy resource holds, but only so often: Hold never times out, so it must turn into a plain error.
func Test_Mock_AgentRegistry_RetriesHoldCapped(t *testing.T) {
	a := assert.New(t)

	retries := &agentRegistryRetries{}
	var hold liberrors.ErrHoldResource

	for range agentRegistryMaxChecks {
		a.True(errors.As(retries.hold("busy"), &hold))
	}

	err := retries.hold("busy")
	a.Error(err)
	a.False(errors.As(err, &hold))
	a.ErrorContains(err, fmt.Sprintf("busy, still the case after %d checks", agentRegistryMaxChecks))

	// An accepted request doesn't give a resource that keeps holding more chances.
	retries.accepted()
	a.False(errors.As(retries.hold("busy"), &hold))
}

// The checks of one request are capped and only an accepted request starts a new round, so a resource that
// never settles can't keep a run waiting.
func Test_Mock_AgentRegistry_RetriesWaitCapped(t *testing.T) {
	a := assert.New(t)

	retries := &agentRegistryRetries{}
	var wait liberrors.ErrWaitResource

	for range agentRegistryMaxChecks {
		a.True(errors.As(retries.wait("registry deletion", "DELETING"), &wait))
	}

	err := retries.wait("registry deletion", "DELETING")
	a.False(errors.As(err, &wait))
	a.EqualError(err, fmt.Sprintf("registry deletion did not finish after %d checks, status is DELETING",
		agentRegistryMaxChecks))

	// The cap carries the last Remove error when there is one.
	removeErr := testAgentRegistryConflict("DeleteRegistry")
	a.ErrorIs(retries.record(removeErr), removeErr)
	a.ErrorIs(retries.wait("registry deletion", "DELETING"), removeErr)

	// A hold isn't a failure, so it clears the error.
	a.Nil(agentRegistryRemoveFailure(liberrors.ErrHoldResource("busy")))
	a.Error(retries.record(liberrors.ErrHoldResource("busy")))
	a.Nil(retries.removeErr)

	retries.accepted()
	a.True(errors.As(retries.wait("registry deletion", "DELETING"), &wait))
}

// record notes whether Remove held, so the HandleWait of the same pass can leave the item held.
func Test_Mock_AgentRegistry_RetriesRecordHeld(t *testing.T) {
	a := assert.New(t)

	retries := &agentRegistryRetries{}

	a.Error(retries.record(retries.hold("busy")))
	a.True(retries.held)

	removeErr := testAgentRegistryConflict("DeleteRegistry")
	a.ErrorIs(retries.record(removeErr), removeErr)
	a.False(retries.held)

	a.Error(retries.record(retries.hold("busy")))
	a.NoError(retries.record(nil))
	a.False(retries.held)
}
